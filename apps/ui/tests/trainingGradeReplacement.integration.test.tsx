import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  useCommitTrainingPilotDraft,
  useTrainingPilotController,
} from "@/components/training/pilot/useTrainingPilotController";
import { useTrainingExerciseSession } from "@/components/training/useTrainingExerciseSession";
import { DEFAULT_PLATFORM_FETCH_TIMEOUT_MS } from "@/lib/platform/platformFetchWithTimeout";
import {
  readPendingTrainingGrade,
  readSettledTrainingGrade,
  startTrainingGradeDelivery,
} from "@/lib/training/trainingGradeOutbox";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import type { TrainingSession } from "@/lib/trainingService";

const { startMeaningSession, updateScope } = vi.hoisted(() => ({
  startMeaningSession: vi.fn(),
  updateScope: vi.fn(),
}));
vi.mock("@/lib/trainingService", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/trainingService")>(),
  startTrainingSession: startMeaningSession,
  updateActiveTrainingScope: updateScope,
}));
vi.mock("@/lib/platform/platformV2Http", () => ({
  platformV2AuthenticatedJsonHeaders: async () => ({ "content-type": "application/json" }),
}));

const learner = "learner";
const idiomRun = { sessionId: "idiom-run", completedActions: 0, plannedTotal: 2 };
const first = { status: "ready" as const, ordinal: 1, targetId: "first", targetKey: "first", entryId: "entry-first" };
const successor = { ...first, ordinal: 2, targetId: "successor", targetKey: "successor", entryId: "entry-successor" };
const collection = { id: "collection", name: "Dutch", type: "curated" as const };
const draft: TrainingSetupDraft = {
  family: "meaning", scenarioId: "understanding", modes: ["word-to-definition"],
  cardFilter: "both", listValue: collection.id, newReviewRatio: 50, dateWindow: "all",
  sourceValue: "all", sessionSize: 10,
};

function installLocks() {
  const held = new Map<string, Promise<void>>();
  vi.stubGlobal("navigator", {
    locks: {
      request: async (name: string, ...args: unknown[]) => {
        const run = args.at(-1) as (lock: object | null) => Promise<unknown>;
        const options = args.length === 2 ? args[0] as LockOptions : {};
        if (options.ifAvailable && held.has(name)) return run(null);
        while (held.has(name)) await held.get(name);
        let release!: () => void;
        held.set(name, new Promise(resolve => { release = resolve; }));
        try {
          return await run({});
        } finally {
          held.delete(name);
          release();
        }
      },
    },
  });
  return held;
}

function renderIdiomRun(onProgress: () => void) {
  const content = { text: "exercise" };
  return renderHook(() => useTrainingExerciseSession({
    identity: idiomRun.sessionId,
    preparationIdentity: "nl-en",
    session: idiomRun,
    onProgress,
    onSuperseded: vi.fn(),
    adapter: {
      next: async () => first,
      capturePreparation: () => async () => ({ state: "ready", content }),
      markUnavailable: vi.fn(),
      act: vi.fn(),
      timing: { selection: "next-card.selection", preparation: "next-card.lookup" },
    },
    lookahead: {
      userId: learner,
      lane: "idiom",
      prepare: async () => ({
        candidate: successor,
        content,
        permit: { permitId: "permit", runGeneration: 1, expiresAt: new Date(Date.now() + 60_000).toISOString() },
      }),
      createGrade: (candidate, reviewResult, clientEventId) => ({
        actionId: "review-exercise", clientEventId, reviewResult, trainingSessionId: idiomRun.sessionId,
        target: { kind: "training-exercise", family: "idiom", direction: "direct", targetId: candidate.targetId, stateRevision: "untracked" },
      }),
    },
  }));
}

function renderReplacement(reportError: (message: string | null) => void) {
  const loadScenarios = async () => [{
    id: "understanding", nameEn: "Understanding", cardModes: draft.modes,
    graduationThreshold: 0, enabled: true, sortOrder: 0,
  }];
  return renderHook(() => {
    const onCommitDraft = useCommitTrainingPilotDraft({
      userId: learner, languageCode: "nl", resolveList: () => collection, reportError,
      applyListLocally: vi.fn(), applyPreferences: vi.fn(), applyFocusFilter: vi.fn(),
      resetQueue: vi.fn(), loadStats: vi.fn(), loadWord: async () => "loaded",
    });
    return useTrainingPilotController({
      enabled: true, interfaceLanguage: "en", setupPrerequisites: "ready",
      activeScenario: draft.scenarioId, enabledModes: draft.modes, cardFilter: draft.cardFilter,
      activeListValue: draft.listValue, newReviewRatio: draft.newReviewRatio, sessionSize: 10,
      focusFilter: { dateWindow: draft.dateWindow },
      listOptions: [{ value: collection.id, label: collection.name }], dictionaryOptions: [], sourceOptions: [],
      onCommitDraft, onRetry: vi.fn(), loadTrainingScenarios: loadScenarios,
    });
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  startMeaningSession.mockReset();
  updateScope.mockReset();
  localStorage.clear();
});

test.each(["offline", "stalled"] as const)(
  "blocks a replacement Start after leaving an idiom run while grade delivery is %s",
  async failure => {
    const held = installLocks();
    const requests: Array<{ path: string; eventId: string; signal?: AbortSignal | null }> = [];
    const serverGrades: string[] = [];
    let network: "offline" | "stalled" | "connected" = "offline";
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      expect(init.method).toBe("POST");
      const { clientEventId } = JSON.parse(String(init.body));
      requests.push({ path, eventId: clientEventId, signal: init.signal });
      if (network === "offline") throw new TypeError("disconnected before sending");
      if (network === "stalled") return new Promise<Response>(() => {});
      expect(path).toBe("/api/platform/v2/actions");
      serverGrades.push(clientEventId);
      return Response.json({
        contractVersion: "platform-action-v2", actionId: "review-exercise", clientEventId, accepted: true,
        exercise: {
          family: "idiom", direction: "direct", targetId: first.targetId, targetKey: first.targetKey,
          state: {
            stateRevision: "graded", fsrsReps: 1, fsrsLapses: 0, seenCount: 1, successCount: 1,
            fsrsEnabled: true, hidden: false, inLearning: false, lastResult: "success",
          },
        },
      });
    });
    updateScope.mockResolvedValue({ error: null });
    startMeaningSession.mockImplementation(async () => {
      expect(serverGrades).toEqual([requests[0].eventId]);
      return {
        sessionId: "meaning-run", plannedTotal: 1, plannedNew: 1, plannedReview: 0,
        plannedPractice: 0, plannedAt: new Date().toISOString(),
      } satisfies TrainingSession;
    });
    const onRejected = vi.fn();
    const stopDelivery = startTrainingGradeDelivery(learner, onRejected);
    try {
      const reportError = vi.fn();
      const replacement = renderReplacement(reportError);
      await waitFor(() => expect(replacement.result.current.scenarioOptions).toHaveLength(1));
      act(() => {
        replacement.result.current.setExerciseFamilyForResume("idiom");
        replacement.result.current.resumeSession();
      });
      expect(replacement.result.current.surface).toBe("session");
      const generation = replacement.result.current.sessionGeneration;

      const onProgress = vi.fn();
      const idioms = renderIdiomRun(onProgress);
      await waitFor(() => expect(idioms.result.current.candidate?.targetId).toBe(first.targetId));
      await act(async () => { idioms.result.current.prepareSuccessor(); });
      await act(async () => { await idioms.result.current.grade("success"); });
      expect(idioms.result.current.candidate?.targetId).toBe(successor.targetId);
      await waitFor(() => {
        expect(requests.map(request => request.path)).toEqual([
          "/api/platform/v2/actions", "/api/platform/v2/actions/reconcile",
        ]);
        expect(held.size).toBe(0);
      });
      expect(serverGrades).toEqual([]);
      const saved = readPendingTrainingGrade(learner, "idiom");
      const eventId = saved?.request.clientEventId;
      expect(eventId).toBeTruthy();
      expect(eventId).toBe(requests[0].eventId);
      act(() => replacement.result.current.returnToToday());
      idioms.unmount();

      if (failure === "stalled") vi.useFakeTimers();
      network = failure;
      let blockedStart!: Promise<boolean>;
      await act(async () => { blockedStart = replacement.result.current.startSession(draft); });
      if (failure === "stalled") {
        await act(async () => { await vi.advanceTimersByTimeAsync(2 * DEFAULT_PLATFORM_FETCH_TIMEOUT_MS - 1); });
        expect(replacement.result.current.startPending).toBe(true);
        expect(reportError).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(requests.slice(2).map(request => request.signal?.aborted)).toEqual([true, true]);
        vi.useRealTimers();
      }
      await act(async () => { await expect(blockedStart).resolves.toBe(false); });
      expect(reportError).toHaveBeenLastCalledWith("training_grade_delivery_pending");
      expect(replacement.result.current.startPending).toBe(false);
      expect(replacement.result.current.surface).toBe("today");
      expect(replacement.result.current.sessionGeneration).toBe(generation);
      expect(updateScope).not.toHaveBeenCalled();
      expect(startMeaningSession).not.toHaveBeenCalled();
      expect(readPendingTrainingGrade(learner, "idiom")).toEqual(saved);

      network = "connected";
      await act(async () => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => expect(readSettledTrainingGrade(learner, "idiom")).toEqual([{ kind: "accepted", grade: saved }]));
      expect(readPendingTrainingGrade(learner, "idiom")).toBeNull();
      expect(requests.map(request => request.eventId)).toEqual(Array(5).fill(eventId));
      expect(onProgress).not.toHaveBeenCalled();
      expect(onRejected).not.toHaveBeenCalled();

      await act(async () => { await expect(replacement.result.current.startSession(draft)).resolves.toBe(true); });
      expect(updateScope).toHaveBeenCalledOnce();
      expect(startMeaningSession).toHaveBeenCalledOnce();
      expect(reportError).toHaveBeenLastCalledWith(null);
      expect(replacement.result.current.surface).toBe("session");
      expect(replacement.result.current.initialDraft.family).toBe("meaning");
      expect(replacement.result.current.sessionGeneration).toBe(generation + 1);
    } finally {
      stopDelivery();
    }
  },
);
