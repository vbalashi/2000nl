import { afterEach, expect, test, vi } from "vitest";
import {
  deliverPendingTrainingGrade,
  persistTrainingGrade,
  readPendingTrainingGrade,
  readSettledTrainingGrade,
  type PendingTrainingGrade,
} from "@/lib/training/trainingGradeOutbox";

const submit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/platformV2TrainingActionClient", () => ({
  PlatformTrainingActionError: class extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
  submitQueuedPlatformV2TrainingAction: submit,
}));

const grade: PendingTrainingGrade = {
  transitionId: "transition-1",
  request: {
    actionId: "review-card", trainingSessionId: "run", clientEventId: "event",
    target: { kind: "sense-card", entryId: "entry", cardTypeId: "word-to-definition", stateRevision: "revision" },
    reviewResult: "success",
  },
};

afterEach(() => {
  window.localStorage.clear();
  submit.mockReset();
  vi.unstubAllGlobals();
});

test("persists one answer before delivery and sends the identical request after a disconnect", async () => {
  vi.stubGlobal("navigator", {
    locks: { request: async (_key: string, _options: object, callback: (lock: object) => unknown) => callback({}) },
  });
  const result = vi.fn();
  expect(await persistTrainingGrade("learner", grade)).toBe(true);
  expect(readPendingTrainingGrade("learner")).toEqual(grade);
  expect(readPendingTrainingGrade("another-learner")).toBeNull();
  expect(await persistTrainingGrade("learner", grade)).toBe(false);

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
  expect(readSettledTrainingGrade("learner")).toEqual({ kind: "accepted", grade });
  const next = { ...grade, request: { ...grade.request, trainingSessionId: "another-run" } };
  expect(await persistTrainingGrade("learner", next)).toBe(true);
  expect(readPendingTrainingGrade("learner")).toEqual(next);
});
