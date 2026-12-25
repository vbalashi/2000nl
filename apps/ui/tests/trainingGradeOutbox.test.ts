import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  deliverPendingTrainingGrade,
  unreadGradeRejection,
  dismissGradeRejection,
  hasPendingTrainingGrade,
  persistTrainingGrade,
  readPendingTrainingGrade,
  readSettledTrainingGrade,
  startTrainingGradeDelivery,
  withTrainingGradeStartBarrier,
  type PendingTrainingGrade,
} from "@/lib/training/trainingGradeOutbox";

const { submit, submitIdiom, submitTranslation, promote, ActionError } = vi.hoisted(() => ({
  submit: vi.fn(),
  submitIdiom: vi.fn(),
  submitTranslation: vi.fn(),
  promote: vi.fn(),
  ActionError: class extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
}));
vi.mock("@/lib/platform/platformV2TrainingActionClient", () => ({
  PlatformTrainingActionError: ActionError,
  submitQueuedPlatformV2TrainingAction: submit,
}));
vi.mock("@/lib/platform/trainingCurrentCardClient", () => ({ promoteNextTrainingCard: promote }));
vi.mock("@/lib/platform/platformV2IdiomExerciseClient", () => ({ submitIdiomExerciseAction: submitIdiom }));
vi.mock("@/lib/platform/platformV2TranslationExerciseClient", () => ({ submitTranslationExerciseAction: submitTranslation }));

const grade = {
  transitionId: "transition-1",
  request: {
    actionId: "review-card", trainingSessionId: "run", clientEventId: "event",
    target: { kind: "sense-card", entryId: "entry", cardTypeId: "word-to-definition", stateRevision: "revision" },
    reviewResult: "success",
  },
} satisfies PendingTrainingGrade;

const second: PendingTrainingGrade = {
  transitionId: "transition-2",
  previousEventId: grade.request.clientEventId,
  reservation: {
    permitId: "reserved",
    target: { sessionId: "run", entryId: "entry-2", cardTypeId: "word-to-definition",
      sourceVersion: 1, stateRevision: "revision" },
  },
  request: { ...grade.request, clientEventId: "event-2", target: { ...grade.request.target, entryId: "entry-2" } },
};

const idiomGrade = {
  transitionId: "idiom-rating",
  request: {
    actionId: "review-exercise", trainingSessionId: "idiom-run", clientEventId: "idiom-event",
    target: { kind: "training-exercise", family: "idiom", direction: "direct", targetId: "idiom", stateRevision: "untracked" },
    reviewResult: "success",
  },
} satisfies PendingTrainingGrade;

beforeEach(() => {
  const held = new Map<string, Promise<void>>();
  vi.stubGlobal("navigator", {
    locks: { request: async (key: string, ...args: unknown[]) => {
      const callback = args.at(-1) as (lock: object | null) => Promise<unknown>;
      const options = args.length === 2 ? args[0] as LockOptions : {};
      if (options.ifAvailable && held.has(key)) return callback(null);
      while (held.has(key)) await held.get(key);
      let release!: () => void;
      held.set(key, new Promise(resolve => { release = resolve; }));
      try { return await callback({}); } finally { held.delete(key); release(); }
    } },
  });
  promote.mockResolvedValue({});
});

afterEach(() => {
  window.localStorage.clear();
  submit.mockReset();
  submitIdiom.mockReset();
  submitTranslation.mockReset();
  promote.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("the account reports a terminal rejection from a background reconnect", async () => {
  const notify = vi.fn();
  const stop = startTrainingGradeDelivery("learner", notify);
  try {
    submitIdiom.mockRejectedValueOnce(new TypeError("disconnected"))
      .mockRejectedValueOnce(new ActionError("training_session_superseded", 409));
    await persistTrainingGrade("learner", idiomGrade);
    await deliverPendingTrainingGrade("learner", vi.fn(), "idiom");
    expect(readPendingTrainingGrade("learner", "idiom")).toEqual(idiomGrade);

    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledExactlyOnceWith({
      kind: "rejected", grade: idiomGrade, code: "training_session_superseded",
    }));
    expect(submitIdiom.mock.calls).toEqual([[idiomGrade.request, "learner"], [idiomGrade.request, "learner"]]);
    expect(readPendingTrainingGrade("learner", "idiom")).toBeNull();
  } finally {
    stop();
  }
});

test("replacement in another family waits for the former run's grade and blocks while offline", async () => {
  const startTranslation = vi.fn().mockResolvedValue("translation-run");
  await persistTrainingGrade("learner", idiomGrade);
  submitIdiom.mockRejectedValueOnce(new TypeError("offline"));
  const replace = () => withTrainingGradeStartBarrier("learner", () => true, startTranslation);
  await expect(replace()).resolves.toEqual({ kind: "blocked" });
  expect(startTranslation).not.toHaveBeenCalled();
  expect(readPendingTrainingGrade("learner", "idiom")).toEqual(idiomGrade);

  let accept!: () => void;
  submitIdiom.mockReturnValueOnce(new Promise<void>(resolve => { accept = resolve; }));
  const delivery = deliverPendingTrainingGrade("learner", vi.fn(), "idiom");
  await vi.waitFor(() => expect(submitIdiom).toHaveBeenCalledTimes(2));
  const replacing = replace();
  await expect(persistTrainingGrade("learner", grade)).resolves.toBe("occupied");
  expect(startTranslation).not.toHaveBeenCalled();

  accept();
  await delivery;
  await expect(replacing).resolves.toEqual({ kind: "started", value: "translation-run" });
  expect(startTranslation).toHaveBeenCalledOnce();
  expect(readPendingTrainingGrade("learner", "idiom")).toBeNull();
  expect(submitIdiom.mock.calls).toEqual([[idiomGrade.request, "learner"], [idiomGrade.request, "learner"]]);
});

test("persists one answer before delivery and sends the identical request after a disconnect", async () => {
  const result = vi.fn();
  expect(await persistTrainingGrade("learner", grade)).toBe("saved");
  expect(readPendingTrainingGrade("learner")).toEqual(grade);
  expect(readPendingTrainingGrade("another-learner")).toBeNull();
  expect(await persistTrainingGrade("learner", grade)).toBe("occupied");

  submit.mockRejectedValueOnce(new TypeError("disconnected")).mockResolvedValueOnce({});
  await deliverPendingTrainingGrade("learner", result);
  expect(result).toHaveBeenLastCalledWith({ kind: "pending", grade });
  expect(readPendingTrainingGrade("learner")).toEqual(grade);
  await deliverPendingTrainingGrade("learner", result);
  expect(result).toHaveBeenLastCalledWith({ kind: "accepted", grade });
  expect(submit.mock.calls).toEqual([
    ["learner", grade.request, grade.transitionId],
    ["learner", grade.request, grade.transitionId],
  ]);
  expect(readPendingTrainingGrade("learner")).toBeNull();
  expect(readSettledTrainingGrade("learner")).toEqual([{ kind: "accepted", grade }]);
  const next = { ...grade, request: { ...grade.request, trainingSessionId: "another-run" } };
  expect(await persistTrainingGrade("learner", next)).toBe("saved");
  expect(readPendingTrainingGrade("learner")).toEqual(next);
});

test("persists B while A is being delivered, then sends B only after A settles", async () => {
  let accept!: () => void;
  submit.mockImplementationOnce(() => new Promise<void>(resolve => { accept = resolve; })).mockResolvedValue({});
  const result = vi.fn();
  expect(await persistTrainingGrade("learner", grade)).toBe("saved");
  const delivery = deliverPendingTrainingGrade("learner", result);
  await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(await persistTrainingGrade("learner", second)).toBe("saved");
  expect(hasPendingTrainingGrade("learner", "run", "entry-2", "word-to-definition")).toBe(true);
  expect(await persistTrainingGrade("learner", second)).toBe("occupied");
  expect(promote).not.toHaveBeenCalled();
  accept();
  await delivery;
  expect(submit.mock.calls.map(([, request]) => request.clientEventId)).toEqual(["event", "event-2"]);
  expect(promote).toHaveBeenCalledExactlyOnceWith("learner", second.reservation!.target, "reserved");
  expect(readPendingTrainingGrade("learner")).toBeNull();
});

test.each(["training_session_member_not_available", "training_session_superseded"])(
  "retires the dependent intent when the head fails with %s", async code => {
  submit.mockRejectedValueOnce(new ActionError(code, 409));
  const result = vi.fn();
  await persistTrainingGrade("learner", grade);
  await persistTrainingGrade("learner", second);
  await deliverPendingTrainingGrade("learner", result);
  expect(submit).toHaveBeenCalledOnce();
  expect(readSettledTrainingGrade("learner")).toEqual([
    { kind: "rejected", grade, code }, { kind: "rejected", grade: second, code },
  ]);
  expect(readPendingTrainingGrade("learner")).toBeNull();
});

test("unblocks the active card when the successful receipt cannot be written", async () => {
  submit.mockResolvedValue({});
  await persistTrainingGrade("learner", grade);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  const result = vi.fn();
  await deliverPendingTrainingGrade("learner", result);
  expect(result).toHaveBeenCalledExactlyOnceWith({ kind: "accepted", grade });
  expect(readPendingTrainingGrade("learner")).toBeNull();
});

test("a rejection arriving after sign-out remains visible only to its owner until dismissed", async () => {
  await persistTrainingGrade("learner", idiomGrade);
  const notify = vi.fn();
  let reject!: (reason: Error) => void;
  submitIdiom.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const stop = startTrainingGradeDelivery("learner", notify);
  await vi.waitFor(() => expect(submitIdiom).toHaveBeenCalledOnce());
  stop();
  reject(new ActionError("training_session_superseded", 409));
  const id = idiomGrade.request.clientEventId;
  await vi.waitFor(() => expect(unreadGradeRejection("learner")).toBe(id));
  expect(notify).not.toHaveBeenCalled();
  expect(unreadGradeRejection("other")).toBeNull();
  dismissGradeRejection("learner", "older");
  expect(unreadGradeRejection("learner")).toBe(id);
  dismissGradeRejection("learner", id);
  expect(unreadGradeRejection("learner")).toBeNull();
});

test("settles a quota rejection and does not resubmit either dependent grade after reconnect", async () => {
  submit.mockRejectedValue(new ActionError("daily_exercise_limit_reached", 409));
  await persistTrainingGrade("learner", grade);
  await persistTrainingGrade("learner", second);
  const settle = vi.fn();

  await deliverPendingTrainingGrade("learner", settle);
  await deliverPendingTrainingGrade("learner", settle);

  expect(readPendingTrainingGrade("learner")).toBeNull();
  expect(settle).toHaveBeenNthCalledWith(1, { kind: "rejected", grade, code: "daily_exercise_limit_reached" });
  expect(settle).toHaveBeenNthCalledWith(2, { kind: "rejected", grade: second, code: "training_session_member_not_available" });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(promote).not.toHaveBeenCalled();
});
