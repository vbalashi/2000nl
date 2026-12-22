import { beforeEach, expect, test, vi } from "vitest";
import { isEmptyTrainingPlan } from "@/lib/training/emptyTrainingPlan";
import { fetchTrainingSessionSnapshot, startTrainingSession } from "@/lib/training/selectionService";
import {
  fetchPlatformV2IdiomTrainingSessionSnapshot, startPlatformV2IdiomTrainingSession,
} from "@/lib/platform/platformV2IdiomExerciseClient";
import {
  fetchPlatformV2TranslationTrainingSessionSnapshot, startPlatformV2TranslationTrainingSession,
} from "@/lib/platform/platformV2TranslationExerciseClient";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc } }));

const empty = { runStatus: "empty", plannedTotal: 0 };
const input = {
  userId: "learner", requestId: "request", expectedRunGeneration: 3, sessionSize: 10,
  listId: null, listType: "user", cardFilter: "review", newReviewRatio: 2,
  trainingFilter: { dateWindow: "all" },
} as const;

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: empty, error: null });
});

test("words and reverse context starts accept an empty plan without reading or replacing a session", async () => {
  await expect(startTrainingSession("learner", ["word-to-definition"], input, "request", 3)).resolves.toEqual(empty);
  await expect(startTrainingSession("learner", ["definition-to-word"], {
    ...input, trainingFilter: { dateWindow: "all", presentationMode: "word-in-context" },
  }, "request", 3)).resolves.toEqual(empty);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith("start_training_session", expect.objectContaining({
    p_training_filter: expect.objectContaining({ presentationMode: "word-in-context" }),
  }));
});

test("exercise starts accept the same no-session result", async () => {
  await expect(startPlatformV2TranslationTrainingSession(input)).resolves.toEqual(empty);
  await expect(startPlatformV2IdiomTrainingSession({ ...input, direction: "direct" })).resolves.toEqual(empty);
  expect(rpc).toHaveBeenCalledTimes(2);
});

test("empty responses never satisfy snapshot contracts", async () => {
  await expect(fetchTrainingSessionSnapshot("learner", "existing")).resolves.toBeNull();
  await expect(fetchPlatformV2TranslationTrainingSessionSnapshot("learner", "existing"))
    .rejects.toThrow("invalid_platform_v2_translation_session_snapshot");
  await expect(fetchPlatformV2IdiomTrainingSessionSnapshot("learner", "existing"))
    .rejects.toThrow("invalid_platform_v2_idiom_session_snapshot");
});

test("an ambiguous response does not hide a protocol failure", async () => {
  for (const invalid of [null, [], {}, { plannedTotal: 0 }, { ...empty, plannedTotal: "0" },
    { ...empty, plannedTotal: 1 }, { ...empty, runGeneration: 4 }, { ...empty, sessionId: null }]) {
    expect(isEmptyTrainingPlan(invalid)).toBe(false);
  }
  rpc.mockResolvedValue({ data: { ...empty, sessionId: "existing" }, error: null });
  await expect(startTrainingSession("learner", ["word-to-definition"], input, "request", 3)).resolves.toBeNull();
  await expect(startPlatformV2TranslationTrainingSession(input)).rejects.toThrow("invalid_platform_v2_translation_session");
  await expect(startPlatformV2IdiomTrainingSession({ ...input, direction: "mixed" }))
    .rejects.toThrow("invalid_platform_v2_idiom_session_response");
});
