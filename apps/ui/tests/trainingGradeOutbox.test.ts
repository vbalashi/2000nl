import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  deliverPendingTrainingGrade,
  hasPendingTrainingGrade,
  persistTrainingGrade,
  readPendingTrainingGrade,
  readSettledTrainingGrade,
  type PendingTrainingGrade,
} from "@/lib/training/trainingGradeOutbox";

const { submit, promote, ActionError } = vi.hoisted(() => ({
  submit: vi.fn(),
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

beforeEach(() => {
  const held = new Set<string>();
  vi.stubGlobal("navigator", {
    locks: { request: async (key: string, ...args: unknown[]) => {
      const callback = args.at(-1) as (lock: object | null) => Promise<unknown>;
      if (held.has(key)) return callback(null);
      held.add(key);
      try { return await callback({}); } finally { held.delete(key); }
    } },
  });
  promote.mockResolvedValue({});
});

afterEach(() => {
  window.localStorage.clear();
  submit.mockReset();
  promote.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
