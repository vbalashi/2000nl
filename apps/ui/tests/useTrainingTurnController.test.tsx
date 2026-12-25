import { act, renderHook, waitFor } from "@testing-library/react";
import {
  beforeEach,
  describe,
  expect,
  test,
  vi,
  type MockedFunction,
} from "vitest";
import { useTrainingTurnController } from "@/components/training/useTrainingTurnController";
import type { TrainingTurnSelectionRequest } from "@/components/training/useTrainingTurnSelectionPort";
import type { TrainingMode, TrainingWord } from "@/lib/types";
import {
  TrainingSessionMemberUnavailableError,
  type TrainingSessionUnavailableReason,
} from "@/lib/training/selectionService";

const prepared = vi.hoisted(() => ({
  candidate: null as any,
  consume: vi.fn(),
  reset: vi.fn(),
  warm: vi.fn(),
  refresh: vi.fn(),
  peek: vi.fn(),
  revalidate: vi.fn((candidate: { v2Ready: unknown }) => candidate.v2Ready),
  selectNext: null as null | ((queueTurn: "new" | "review", cardKey: string) => Promise<TrainingWord | null>),
}));
const outbox = vi.hoisted(() => ({ read: vi.fn(), persist: vi.fn(), deliver: vi.fn() }));
vi.mock("@/lib/training/trainingGradeOutbox", () => ({
  readPendingTrainingGrade: outbox.read,
  readSettledTrainingGrade: () => [],
  hasPendingTrainingGrade: () => false,
  subscribeToTrainingGradeStorage: () => () => undefined,
  persistTrainingGrade: outbox.persist,
  deliverPendingTrainingGrade: outbox.deliver,
}));
const transitionTiming = vi.hoisted(() => ({
  begin: vi.fn(),
  measure: vi.fn(),
  record: vi.fn(),
  finish: vi.fn(),
  failEntry: vi.fn(),
  register: vi.fn(),
}));

vi.mock("@/components/training/v2/usePreparedNextTrainingTurn", () => ({
  usePreparedNextTrainingTurn: (input: {
    selectNext: (
      queueTurn: "new" | "review",
      cardKey: string,
    ) => Promise<TrainingWord | null>;
  }) => {
    prepared.selectNext = input.selectNext;
    return {
      warmWord: prepared.warm,
      refreshForCard: prepared.refresh,
      revalidateAfterCommit: prepared.revalidate,
      consumeForCard: prepared.consume,
      peekReservation: prepared.peek,
      reset: prepared.reset,
      nextTransitionId: "transition-1",
    };
  },
}));

vi.mock("@/lib/platform/platformV2TrainingClient", () => ({
  clearPlatformV2TrainingClientCaches: vi.fn(),
}));

vi.mock("@/lib/training/trainingTransitionTiming", () => ({
  beginTrainingUserTransition: (...args: unknown[]) =>
    transitionTiming.begin(...args),
  markTrainingEntryPresentationStarted: vi.fn(),
  claimTrainingEntryPresentation: (...args: unknown[]) =>
    transitionTiming.register(...args),
  createTrainingTransitionId: vi.fn(() => "generated-transition"),
  finishTrainingUserTransition: (...args: unknown[]) =>
    transitionTiming.finish(...args),
  recordTrainingEntryTerminalFailure: (...args: unknown[]) =>
    transitionTiming.failEntry(...args),
  recordTrainingTransitionTiming: (...args: unknown[]) =>
    transitionTiming.record(...args),
  measureTrainingTransitionStage: async (
    transitionId: string,
    stage: string,
    operation: () => Promise<unknown>,
  ) => {
    transitionTiming.measure(transitionId, stage);
    return operation();
  },
}));

const word1: TrainingWord = {
  id: "word-1",
  headword: "huis",
  raw: {},
  mode: "word-to-definition",
  isFirstEncounter: false,
};
const word2: TrainingWord = {
  ...word1,
  id: "word-2",
  headword: "boom",
};

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (cause: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function renderController(overrides: {
  currentWord?: TrainingWord | null;
  enableOneAhead?: boolean;
  limitSpeculation?: boolean;
  wordInContext?: boolean;
  currentDisplayAcknowledged?: boolean;
  selectNext?: (request: TrainingTurnSelectionRequest) => Promise<TrainingWord | null>;
  setCurrentWord?: (word: TrainingWord | null) => void;
  lookupOverride?: (wordId: string) => Promise<TrainingWord | null>;
  markUnavailable?: (input: {
    sessionId?: string | null;
    entryId: string;
    cardTypeId: TrainingMode;
    reason: TrainingSessionUnavailableReason;
  }) => Promise<boolean>;
  recoverLoadErrors?: boolean;
  sessionPlannedTotal?: number | null;
  sessionConsumedCardKeys?: string[];
  trainingSessionId?: string | null;
  onSessionCardAccepted?: (cardKey: string) => void;
} = {}) {
  const selectNext = (overrides.selectNext ??
    vi.fn().mockResolvedValue(word2)) as MockedFunction<
    (request: TrainingTurnSelectionRequest) => Promise<TrainingWord | null>
  >;
  const setCurrentWord = (overrides.setCurrentWord ?? vi.fn()) as MockedFunction<
    (word: TrainingWord | null) => void
  >;
  const refreshAfterAccepted = vi.fn().mockResolvedValue(undefined);
  const lookupOverride = vi.fn(overrides.lookupOverride ?? (() => Promise.resolve(null)));
  const markUnavailable = vi.fn(
    overrides.markUnavailable ?? (() => Promise.resolve(true)),
  );
  const initialCurrentWord = overrides.currentWord ?? word1;
  const hook = renderHook(
    ({
      sessionScopeKey,
      currentWord,
    }: {
      sessionScopeKey: string;
      currentWord: TrainingWord | null;
    }) =>
      useTrainingTurnController({
      userId: "user-1",
      enableOneAhead: overrides.enableOneAhead,
      limitSpeculation: overrides.limitSpeculation,
      wordInContext: overrides.wordInContext,
      currentDisplayAcknowledged: overrides.currentDisplayAcknowledged,
      currentWord,
      setCurrentWord,
      enabledModes: ["word-to-definition"],
      contentLanguageCode: "nl",
      translationTargetLanguageCode: "en",
      cardFilter: "both",
      newReviewRatio: 2,
      recoverLoadErrors: overrides.recoverLoadErrors ?? true,
      focusFilter: { dateWindow: "all" },
      sessionScopeKey,
      sessionPlannedTotal: overrides.sessionPlannedTotal,
      sessionConsumedCardKeys: overrides.sessionConsumedCardKeys,
      trainingSessionId: overrides.trainingSessionId,
      selection: { selectNext, lookupOverride, markUnavailable },
      refreshAfterAccepted,
      onSessionCardAccepted: overrides.onSessionCardAccepted,
      }),
    {
      initialProps: {
        sessionScopeKey: "default",
        currentWord: initialCurrentWord,
      },
    },
  );
  return {
    ...hook,
    selectNext,
    setCurrentWord,
    refreshAfterAccepted,
    markUnavailable,
  };
}

describe("useTrainingTurnController transition matrix", () => {
  beforeEach(() => {
    prepared.candidate = null;
    prepared.consume.mockReset();
    prepared.consume.mockImplementation(() => prepared.candidate);
    prepared.reset.mockReset();
    prepared.warm.mockReset();
    prepared.warm.mockResolvedValue(true);
    prepared.refresh.mockReset();
    prepared.peek.mockReset();
    outbox.read.mockReset();
    outbox.persist.mockReset();
    outbox.deliver.mockReset();
    prepared.selectNext = null;
    transitionTiming.begin.mockReset();
    transitionTiming.measure.mockReset();
    transitionTiming.record.mockReset();
    transitionTiming.finish.mockReset();
    transitionTiming.failEntry.mockReset();
    transitionTiming.register.mockReset();
  });

  test("locally persists first, presents the reserved successor, then counts the server receipt", async () => {
    const saved = deferred<boolean>();
    const committed = deferred<void>();
    const record = vi.fn();
    const reserved = {
      userId: "user-1", sessionId: "run", cardTypeId: word2.mode,
      lookup: { entry: { entryId: word2.id } },
      permit: { permitId: "prepared", expiresAt: new Date(Date.now() + 60_000).toISOString() },
    };
    prepared.peek.mockReturnValue({ word: word2, reserved });
    outbox.persist.mockImplementation((_user, grade) => saved.promise.then(ok => {
      if (ok) outbox.read.mockReturnValue(grade);
      return ok ? "saved" : "unavailable";
    }));
    outbox.deliver.mockImplementation(async (_user, settle) => {
      await committed.promise;
      const grade = outbox.read();
      outbox.read.mockReturnValue(null);
      settle({ kind: "accepted", grade });
    });
    const controller = renderController({ enableOneAhead: true, trainingSessionId: "run", onSessionCardAccepted: record });
    let click!: ReturnType<typeof controller.result.current.queueProgressAction>;
    act(() => {
      click = controller.result.current.queueProgressAction({
        actionId: "review-card", elementId: "review", messageKey: "senseCard.training.good",
        target: { kind: "sense-card", entryId: word1.id, cardTypeId: "word-to-definition", stateRevision: "state" },
        reviewResult: "success",
      }, "transition");
    });
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    await act(async () => { saved.resolve(true); expect(await click).toBe(true); });
    expect(controller.setCurrentWord).toHaveBeenLastCalledWith(word2);
    expect(record).not.toHaveBeenCalled();
    controller.rerender({ currentWord: word2, sessionScopeKey: "default" });
    expect(controller.result.current.reservedPresentation?.waitingForPreviousGrade).toBe(true);
    await act(async () => { committed.resolve(); });
    expect(record).toHaveBeenCalledExactlyOnceWith("word-1:word-to-definition");
    expect(controller.result.current.reservedPresentation?.waitingForPreviousGrade).toBe(false);
  });

  test("a metered grade remains durable without revealing the prepared successor", async () => {
    const delivered = deferred<void>();
    const record = vi.fn();
    outbox.persist.mockImplementation(async (_user, grade) => {
      outbox.read.mockReturnValue(grade);
      return "saved";
    });
    outbox.deliver.mockImplementation(async (_user, settle) => {
      await delivered.promise;
      const grade = outbox.read();
      outbox.read.mockReturnValue(null);
      settle({ kind: "accepted", grade });
    });
    const controller = renderController({
      enableOneAhead: true, limitSpeculation: true, currentDisplayAcknowledged: true,
      trainingSessionId: "run", sessionPlannedTotal: 1, onSessionCardAccepted: record,
      selectNext: vi.fn().mockResolvedValue(word1),
    });
    await act(async () => { await controller.result.current.loadNextWord(); });
    controller.setCurrentWord.mockClear();

    await act(async () => {
      expect(await controller.result.current.queueProgressAction({
        actionId: "review-card", elementId: "review", messageKey: "senseCard.training.good",
        target: { kind: "sense-card", entryId: word1.id, cardTypeId: "word-to-definition", stateRevision: "state" },
        reviewResult: "success",
      }, "transition")).toBe("queued");
    });
    expect(outbox.persist).toHaveBeenCalledOnce();
    expect(prepared.peek).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();

    await act(async () => delivered.resolve());
    expect(record).toHaveBeenCalledExactlyOnceWith("word-1:word-to-definition");
    expect(controller.setCurrentWord).toHaveBeenCalledExactlyOnceWith(null);
    expect(controller.result.current.usableCandidatesExhausted).toBe(true);
  });

  test("persists a Translation grade once and retains the current card while its successor finishes", async () => {
    const committed = deferred<void>();
    const finished = deferred<object>();
    const record = vi.fn();
    const context = { sessionId: "run", context: { state: "ready" } };
    outbox.persist.mockImplementation(async (_user, grade) => {
      outbox.read.mockReturnValue(grade);
      return "saved";
    });
    outbox.deliver.mockImplementation(async (_user, settle) => {
      await committed.promise;
      const grade = outbox.read();
      outbox.read.mockReturnValue(null);
      settle({ kind: "accepted", grade });
    });
    const controller = renderController({
      enableOneAhead: true, wordInContext: true, currentDisplayAcknowledged: true,
      trainingSessionId: "run", onSessionCardAccepted: record,
    });
    await act(async () => { await controller.result.current.loadNextWord(); });
    controller.setCurrentWord.mockClear();
    prepared.candidate = { word: word2, v2Ready: null, wordContextReady: finished.promise };

    const grade = () => controller.result.current.queueProgressAction({
      actionId: "review-card", elementId: "review", messageKey: "senseCard.training.good",
      target: { kind: "sense-card", entryId: word1.id, cardTypeId: "word-to-definition", stateRevision: "state" },
      reviewResult: "success",
    }, "transition");
    await act(async () => { expect(await grade()).toBe("queued"); });
    const eventId = outbox.persist.mock.calls[0][1].request.clientEventId;
    expect(eventId).toBeTruthy();
    await act(async () => { expect(await grade()).toBe("occupied"); });
    expect(outbox.persist).toHaveBeenCalledOnce();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();

    await act(async () => committed.resolve());
    expect(record).toHaveBeenCalledExactlyOnceWith("word-1:word-to-definition");
    expect(controller.result.current.recoveringQueuedGrade).toBe(true);
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    await act(async () => finished.resolve(context));
    expect(controller.setCurrentWord).toHaveBeenCalledExactlyOnceWith(word2);
    expect(controller.result.current.preparedWordContext).toBe(context);
    expect(outbox.persist.mock.calls[0][1].request.clientEventId).toBe(eventId);
  });

  test("delivers a grade saved after unmount without presenting its successor", async () => {
    const saved = deferred<void>();
    const deliver = vi.fn();
    const record = vi.fn();
    prepared.peek.mockReturnValue({
      word: word2,
      reserved: {
        userId: "user-1", sessionId: "run", cardTypeId: word2.mode,
        lookup: { entry: { entryId: word2.id } },
        permit: { permitId: "prepared", expiresAt: new Date(Date.now() + 60_000).toISOString() },
      },
    });
    outbox.persist.mockImplementation(async (_user, grade) => {
      await saved.promise;
      outbox.read.mockReturnValue(grade);
      return "saved";
    });
    outbox.deliver.mockImplementation(async (_user, settle) => {
      deliver();
      settle({ kind: "accepted", grade: outbox.read() });
      outbox.read.mockReturnValue(null);
    });

    const controller = renderController({ enableOneAhead: true, trainingSessionId: "run", onSessionCardAccepted: record });
    const grade = controller.result.current.queueProgressAction({
      actionId: "review-card", elementId: "review", messageKey: "senseCard.training.good",
      target: { kind: "sense-card", entryId: word1.id, cardTypeId: "word-to-definition", stateRevision: "state" },
      reviewResult: "success",
    }, "transition");
    controller.unmount();
    saved.resolve();

    await expect(grade).resolves.toBe("queued");
    expect(deliver).toHaveBeenCalledOnce();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  test("delivers an old run's saved grade without advancing the current run", async () => {
    const savedGrade = { request: { trainingSessionId: "old-run", clientEventId: "old-grade" } };
    outbox.read.mockReturnValue(savedGrade);
    const processed = vi.fn();
    outbox.deliver.mockImplementation(async (_user, settle) => {
      processed();
      settle({ kind: "rejected", code: "training_session_superseded", grade: savedGrade });
      outbox.read.mockReturnValue(null);
    });
    const recorded = vi.fn();
    const controller = renderController({ enableOneAhead: true, trainingSessionId: "new-run", onSessionCardAccepted: recorded });
    await waitFor(() => expect(processed).toHaveBeenCalledOnce());
    expect(recorded).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    expect(controller.result.current.queuedGradeError).toBeNull();
  });

  test("retains a retry when selection fails after a durable answer was accepted", async () => {
    const delivered = deferred<void>();
    const grade = { transitionId: "queued", request: {
      trainingSessionId: "run", clientEventId: "queued-grade",
      target: { entryId: word1.id, cardTypeId: word1.mode },
    } };
    outbox.read.mockReturnValue(grade);
    outbox.deliver.mockImplementation(async (_user, settle) => {
      await delivered.promise;
      outbox.read.mockReturnValue(null);
      settle({ kind: "accepted", grade });
    });
    const selectNext = vi.fn().mockResolvedValueOnce(word1)
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(word2);
    const controller = renderController({ enableOneAhead: true, trainingSessionId: "run", selectNext });
    await act(async () => { expect(await controller.result.current.loadNextWord()).toBe("loaded"); });
    await act(async () => { delivered.resolve(); });
    await waitFor(() => expect(controller.result.current.acceptedTransitionLoadStalled).toBe(true));
    await act(async () => { expect(await controller.result.current.retryAcceptedTransitionLoad()).toBe("loaded"); });
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(false);
    expect(controller.setCurrentWord).toHaveBeenLastCalledWith(word2);
  });

  test("refreshes only the exact prepared card before a Platform progress action", () => {
    const controller = renderController();

    act(() => controller.result.current.preparePlatformProgressAction());

    expect(prepared.refresh).toHaveBeenCalledOnce();
    expect(prepared.refresh).toHaveBeenCalledWith(
      "word-1:word-to-definition",
    );
  });

  test("keeps consumed session members out of speculative selection after resume", async () => {
    const controller = renderController({
      sessionConsumedCardKeys: ["word-1:word-to-definition"],
    });

    await act(async () => {
      await prepared.selectNext?.("new", "word-2:word-to-definition");
    });

    expect(controller.selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeCardKeys: expect.arrayContaining(["word-1:word-to-definition"]),
      }),
    );
  });

  test("ends a finite session after the planned number of accepted cards", async () => {
    const controller = renderController({ sessionPlannedTotal: 1 });

    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any, "action-terminal");
    });

    expect(controller.setCurrentWord).toHaveBeenCalledWith(null);
    expect(controller.selectNext).not.toHaveBeenCalled();
    expect(controller.result.current.usableCandidatesExhausted).toBe(true);
    expect(controller.refreshAfterAccepted).toHaveBeenCalledWith(
      expect.objectContaining({ sessionComplete: true }),
    );
    expect(transitionTiming.finish).toHaveBeenCalledWith("action-terminal", "session-complete");
    expect(transitionTiming.register).not.toHaveBeenCalled();
  });

  test("a fallback selection keeps the action transition id through presentation", async () => {
    prepared.consume.mockReturnValue(null);
    const controller = renderController();
    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any, "action-fallback");
    });
    expect(transitionTiming.measure).toHaveBeenCalledWith("action-fallback", "next-card.selection");
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
    expect(transitionTiming.register).toHaveBeenCalledWith(word2.id, "action-fallback");
  });

  test("prepared V2 candidate stays owned until its DTO is ready", async () => {
    const readiness = deferred<boolean>();
    prepared.candidate = {
      forWordId: word1.id,
      forCardKey: "word-1:word-to-definition",
      queueTurn: "review",
      word: word2,
      v2Ready: readiness.promise,
      transitionId: "transition-1",
    };
    const controller = renderController();

    let accepted!: Promise<
      | "accepted-next-presented"
      | "accepted-session-complete"
      | "accepted-next-unavailable"
    >;
    act(() => {
      accepted = controller.result.current.acceptPlatformProgressAction({} as any);
    });
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(word2);
    expect(controller.selectNext).not.toHaveBeenCalled();

    await act(async () => readiness.resolve(true));
    await accepted;
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
    expect(controller.selectNext).not.toHaveBeenCalled();
  });

  test("a warm prepared card is claimed by the accepted action, not its speculative id", async () => {
    prepared.candidate = {
      forWordId: word1.id,
      forCardKey: "word-1:word-to-definition",
      queueTurn: "review",
      word: word2,
      v2Ready: Promise.resolve(true),
      transitionId: "speculative-warm",
    };
    const controller = renderController();
    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any, "action-warm");
    });
    expect(transitionTiming.register).toHaveBeenCalledWith(word2.id, "action-warm");
    expect(transitionTiming.register).not.toHaveBeenCalledWith(word2.id, "speculative-warm");
  });

  test("revalidates the prepared card against the accepted entry before presenting it", async () => {
    const sibling: TrainingWord = { ...word1, mode: "definition-to-word" };
    const committed = deferred<boolean>();
    prepared.candidate = {
      forWordId: word1.id,
      forCardKey: "word-1:word-to-definition",
      queueTurn: "review",
      word: sibling,
      v2Ready: Promise.resolve(true),
      transitionId: "transition-1",
    };
    prepared.revalidate.mockImplementationOnce((candidate: { v2Ready: unknown }) => {
      candidate.v2Ready = committed.promise;
      return committed.promise;
    });
    const controller = renderController();

    let accepted!: Promise<unknown>;
    act(() => {
      accepted = controller.result.current.acceptPlatformProgressAction({} as any);
    });
    await act(async () => Promise.resolve());
    expect(prepared.revalidate).toHaveBeenCalledWith(prepared.candidate, word1.id);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(sibling);

    await act(async () => committed.resolve(true));
    await accepted;
    expect(controller.setCurrentWord).toHaveBeenCalledWith(sibling);
  });

  test("missing or still-selecting preparation yields one on-demand owner after acceptance", async () => {
    prepared.consume.mockReturnValue(null);
    const controller = renderController();

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.acceptPlatformProgressAction(
        {} as any,
      );
    });

    expect(outcome).toBe("accepted-next-presented");
    expect(controller.selectNext).toHaveBeenCalledTimes(1);
    expect(controller.selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        queueTurn: "review",
        excludeCardKeys: expect.arrayContaining([
          "word-1:word-to-definition",
        ]),
      }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
    expect(transitionTiming.record).toHaveBeenCalledWith(
      expect.objectContaining({
        transitionId: "transition-1",
        stage: "next-card.prefetch",
        outcome: "accepted-miss",
      }),
    );
    expect(prepared.warm).toHaveBeenCalledWith(
      word2,
      undefined,
      "transition-1",
    );
  });

  test("initial selection and preparation share one caller-provided transition", async () => {
    const controller = renderController({ currentWord: null });

    await act(async () => {
      await controller.result.current.loadNextWord({
        transitionId: "initial-entry-189",
      });
    });

    expect(transitionTiming.measure).toHaveBeenCalledWith(
      "initial-entry-189",
      "next-card.selection",
    );
    expect(prepared.warm).toHaveBeenCalledWith(
      word2,
      undefined,
      "initial-entry-189",
    );
  });

  test("does not present a selection that resolves after unmount", async () => {
    const selection = deferred<TrainingWord | null>();
    const selectNext = vi.fn(() => selection.promise);
    const controller = renderController({
      currentWord: null,
      selectNext,
    });
    let pending!: Promise<unknown>;

    act(() => {
      pending = controller.result.current.loadNextWord();
    });
    expect(selectNext).toHaveBeenCalledOnce();

    controller.unmount();
    await act(async () => selection.resolve(word2));

    await expect(pending).resolves.toBe("skipped");
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    expect(prepared.warm).not.toHaveBeenCalled();
  });

  test("does not present a prepared card that resolves after unmount", async () => {
    const readiness = deferred<boolean>();
    prepared.warm.mockReturnValueOnce(readiness.promise);
    const selectNext = vi.fn().mockResolvedValue(word2);
    const controller = renderController({
      currentWord: null,
      selectNext,
    });
    let pending!: Promise<unknown>;

    act(() => {
      pending = controller.result.current.loadNextWord();
    });
    await waitFor(() => expect(prepared.warm).toHaveBeenCalledOnce());

    controller.unmount();
    await act(async () => readiness.resolve(true));

    await expect(pending).resolves.toBe("skipped");
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
  });

  test("ignores an old card projection that resolves after a scope change", async () => {
    const oldProjection = deferred<boolean>();
    const newProjection = deferred<boolean>();
    const oldWord = { ...word2, id: "word-old", headword: "oud" };
    const newWord = { ...word2, id: "word-new", headword: "nieuw" };
    prepared.warm
      .mockReturnValueOnce(oldProjection.promise)
      .mockReturnValueOnce(newProjection.promise);
    const selectNext = vi
      .fn<(request: TrainingTurnSelectionRequest) => Promise<TrainingWord | null>>()
      .mockResolvedValueOnce(oldWord)
      .mockResolvedValueOnce(newWord);
    const controller = renderController({
      currentWord: null,
      selectNext,
    });
    let oldLoad!: Promise<string>;

    act(() => {
      oldLoad = controller.result.current.loadNextWord({
        scenario: "old-scope",
      });
    });
    await waitFor(() => expect(prepared.warm).toHaveBeenCalledTimes(1));

    act(() => {
      controller.result.current.beginSessionScopeChange();
    });
    let newLoad!: Promise<string>;
    act(() => {
      newLoad = controller.result.current.loadNextWord({
        scenario: "new-scope",
      });
    });
    await waitFor(() => expect(prepared.warm).toHaveBeenCalledTimes(2));

    await act(async () => newProjection.resolve(true));
    await expect(newLoad).resolves.toBe("loaded");
    await act(async () => oldProjection.resolve(true));
    await expect(oldLoad).resolves.toBe("skipped");

    expect(controller.setCurrentWord).toHaveBeenCalledOnce();
    expect(controller.setCurrentWord).toHaveBeenCalledWith(newWord);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(oldWord);
  });

  test("does not retry selection after its session failure reconciliation is stale", async () => {
    const retirement = deferred<boolean>();
    const selectNext = vi
      .fn<(request: TrainingTurnSelectionRequest) => Promise<TrainingWord | null>>()
      .mockRejectedValueOnce(
        new TrainingSessionMemberUnavailableError({
          trainingSessionUnavailable: true,
          trainingSessionId: "session-1",
          trainingSessionOrdinal: 1,
          entryId: "word-unavailable",
          cardTypeId: "word-to-definition",
          reason: "dictionary-access-revoked",
        }),
      )
      .mockResolvedValue(word2);
    const markUnavailable = vi.fn(() => retirement.promise);
    const controller = renderController({
      currentWord: null,
      selectNext,
      markUnavailable,
      trainingSessionId: "session-1",
    });
    let pending!: Promise<unknown>;

    act(() => {
      pending = controller.result.current.loadNextWord();
    });
    await waitFor(() => expect(markUnavailable).toHaveBeenCalledOnce());

    act(() => controller.result.current.beginSessionScopeChange());
    await act(async () => retirement.resolve(true));

    await expect(pending).resolves.toBe("skipped");
    expect(selectNext).toHaveBeenCalledOnce();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
  });

  test("issues a new presentation identity when the same card is presented again", async () => {
    const repeatedWord = { ...word1 };
    const controller = renderController({
      currentWord: null,
      selectNext: vi.fn().mockResolvedValue(repeatedWord),
    });

    await act(async () => {
      await controller.result.current.loadNextWord();
    });
    const firstPresentationId = controller.result.current.currentPresentationId;

    await act(async () => {
      await controller.result.current.loadNextWord();
    });
    const secondPresentationId = controller.result.current.currentPresentationId;

    expect(firstPresentationId).toEqual(expect.any(String));
    expect(secondPresentationId).toEqual(expect.any(String));
    expect(secondPresentationId).not.toBe(firstPresentationId);
  });

  test("Platform ambiguity does not advance until reconciliation invokes the accepted port", async () => {
    prepared.consume.mockReturnValue(null);
    const controller = renderController();

    expect(controller.selectNext).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();

    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any);
    });

    expect(controller.selectNext).toHaveBeenCalledTimes(1);
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
  });

  test("reports an accepted mutation with next-card unavailable when recovery retains the same presentation", async () => {
    prepared.consume.mockReturnValue(null);
    const selectNext = vi
      .fn()
      .mockRejectedValueOnce(new Error("next_card_offline"))
      .mockResolvedValueOnce(word2);
    const controller = renderController({ selectNext });

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.acceptPlatformProgressAction(
        {} as any,
      );
    });

    expect(outcome).toBe("accepted-next-unavailable");
    expect(controller.result.current.loadError).toBe("next_card_offline");
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(true);
    expect(controller.setCurrentWord).not.toHaveBeenCalled();

    await act(async () => {
      await controller.result.current.retryAcceptedTransitionLoad();
    });
    expect(selectNext).toHaveBeenCalledTimes(2);
    expect(selectNext.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        queueTurn: "review",
        excludeCardKeys: expect.arrayContaining([
          "word-1:word-to-definition",
        ]),
      }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(false);
  });

  test("reports an accepted card once when the next-card retry is recovered", async () => {
    prepared.consume.mockReturnValue(null);
    const selectNext = vi
      .fn()
      .mockRejectedValueOnce(new Error("next_card_offline"))
      .mockResolvedValueOnce(word2);
    const onSessionCardAccepted = vi.fn();
    const controller = renderController({
      selectNext,
      onSessionCardAccepted,
    });

    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any);
    });

    expect(onSessionCardAccepted).toHaveBeenCalledOnce();
    expect(onSessionCardAccepted).toHaveBeenCalledWith(
      "word-1:word-to-definition",
    );

    await act(async () => {
      await controller.result.current.retryAcceptedTransitionLoad();
    });

    expect(onSessionCardAccepted).toHaveBeenCalledOnce();
  });

  test("a separate authoritative load clears accepted-transition recovery", async () => {
    prepared.consume.mockReturnValue(null);
    const selectNext = vi
      .fn()
      .mockRejectedValueOnce(new Error("next_card_offline"))
      .mockResolvedValueOnce(word2);
    const controller = renderController({ selectNext });

    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any);
    });
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(true);

    await act(async () => {
      await controller.result.current.loadNextWord();
    });

    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(false);
    await expect(
      controller.result.current.retryAcceptedTransitionLoad(),
    ).resolves.toBe("skipped");
  });

  test("retrying a rejected prepared card performs a fresh authoritative selection", async () => {
    const recoveredWord = { ...word2, id: "word-due", headword: "leren" };
    const selectNext = vi.fn().mockResolvedValue(recoveredWord);
    const controller = renderController({
      currentWord: word2,
      selectNext,
    });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "model-invalid",
      );
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeCardKeys: ["word-2:word-to-definition"],
      }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(recoveredWord);
    expect(transitionTiming.begin).toHaveBeenCalledWith(
      expect.any(String),
      "retry",
    );
    expect(prepared.reset).toHaveBeenCalled();

    controller.rerender({
      sessionScopeKey: "default",
      currentWord: recoveredWord,
    });
    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any);
    });
    expect(selectNext).toHaveBeenLastCalledWith(
      expect.objectContaining({
        excludeCardKeys: expect.arrayContaining([
          "word-2:word-to-definition",
          "word-due:word-to-definition",
        ]),
      }),
    );
  });

  test("retries the same card after a transient lookup failure", async () => {
    const selectNext = vi.fn().mockResolvedValue(word2);
    const controller = renderController({
      currentWord: word2,
      selectNext,
    });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "lookup-http-error",
      );
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({ excludeCardKeys: [] }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
  });

  test("does not mark a session member unavailable for a transient lookup failure", async () => {
    const selectNext = vi.fn().mockResolvedValue(word2);
    const markUnavailable = vi.fn().mockResolvedValue(true);
    const controller = renderController({
      currentWord: word2,
      selectNext,
      markUnavailable,
      trainingSessionId: "session-1",
    });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "lookup-http-error",
      );
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(markUnavailable).not.toHaveBeenCalled();
    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({ excludeCardKeys: [] }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
  });

  test("marks a permanent session-card failure before selecting its replacement", async () => {
    const markUnavailable = vi.fn().mockResolvedValue(true);
    const replacement = { ...word2, id: "word-3" };
    const selectNext = vi.fn().mockResolvedValue(replacement);
    const controller = renderController({
      currentWord: word2,
      selectNext,
      markUnavailable,
      trainingSessionId: "session-1",
    });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "reverse-definition-missing",
      );
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(markUnavailable).toHaveBeenCalledWith({
      sessionId: "session-1",
      entryId: "word-2",
      cardTypeId: "word-to-definition",
      reason: "reverse-definition-missing",
    });
    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeCardKeys: ["word-2:word-to-definition"],
      }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(replacement);
  });

  test("retires a permanent selector diagnostic through the explicit mutation path", async () => {
    const markUnavailable = vi.fn().mockResolvedValue(true);
    const replacement = { ...word2, id: "word-3" };
    const selectNext = vi
      .fn()
      .mockRejectedValueOnce(
        new TrainingSessionMemberUnavailableError({
          trainingSessionUnavailable: true,
          trainingSessionId: "session-1",
          trainingSessionOrdinal: 1,
          entryId: "word-2",
          cardTypeId: "word-to-definition",
          reason: "dictionary-access-revoked",
        }),
      )
      .mockResolvedValueOnce(replacement);
    const controller = renderController({
      currentWord: null,
      selectNext,
      markUnavailable,
      trainingSessionId: "session-1",
    });

    await act(async () => {
      await controller.result.current.loadNextWord();
    });

    expect(markUnavailable).toHaveBeenCalledWith({
      sessionId: "session-1",
      entryId: "word-2",
      cardTypeId: "word-to-definition",
      reason: "dictionary-access-revoked",
    });
    expect(selectNext).toHaveBeenCalledTimes(2);
    expect(controller.setCurrentWord).toHaveBeenCalledWith(replacement);
  });

  test("reconciles more than 64 unavailable session members without a fixed cap", async () => {
    const unavailableCount = 65;
    const replacement = { ...word2, id: "word-final" };
    const markUnavailable = vi.fn().mockResolvedValue(true);
    const selectNext = vi
      .fn()
      .mockImplementationOnce(async () => {
        throw new TrainingSessionMemberUnavailableError({
          trainingSessionUnavailable: true,
          trainingSessionId: "session-1",
          trainingSessionOrdinal: 1,
          entryId: "word-unavailable-1",
          cardTypeId: "word-to-definition",
          reason: "projection-missing",
        });
      });
    for (let ordinal = 2; ordinal <= unavailableCount; ordinal += 1) {
      selectNext.mockImplementationOnce(async () => {
        throw new TrainingSessionMemberUnavailableError({
          trainingSessionUnavailable: true,
          trainingSessionId: "session-1",
          trainingSessionOrdinal: ordinal,
          entryId: `word-unavailable-${ordinal}`,
          cardTypeId: "word-to-definition",
          reason: "projection-missing",
        });
      });
    }
    selectNext.mockResolvedValueOnce(replacement);
    const controller = renderController({
      currentWord: null,
      selectNext,
      markUnavailable,
      trainingSessionId: "session-1",
    });

    await act(async () => {
      await controller.result.current.loadNextWord();
    });

    expect(markUnavailable).toHaveBeenCalledTimes(unavailableCount);
    expect(selectNext).toHaveBeenCalledTimes(unavailableCount + 1);
    expect(controller.setCurrentWord).toHaveBeenCalledWith(replacement);
  });

  test("uses the per-request session id when the initial session load races React state", async () => {
    const markUnavailable = vi.fn().mockResolvedValue(true);
    const replacement = { ...word2, id: "word-3" };
    const selectNext = vi
      .fn()
      .mockRejectedValueOnce(
        new TrainingSessionMemberUnavailableError({
          trainingSessionUnavailable: true,
          trainingSessionId: "session-1",
          trainingSessionOrdinal: 1,
          entryId: "word-2",
          cardTypeId: "word-to-definition",
          reason: "dictionary-access-revoked",
        }),
      )
      .mockResolvedValueOnce(replacement);
    const controller = renderController({
      currentWord: null,
      selectNext,
      markUnavailable,
    });

    await act(async () => {
      await controller.result.current.loadNextWord({
        trainingSessionId: "session-1",
      });
    });

    expect(markUnavailable).toHaveBeenCalledWith({
      sessionId: "session-1",
      entryId: "word-2",
      cardTypeId: "word-to-definition",
      reason: "dictionary-access-revoked",
    });
    expect(controller.setCurrentWord).toHaveBeenCalledWith(replacement);
  });

  test("uses the per-request session id when initial-card warmup fails permanently", async () => {
    prepared.warm.mockResolvedValueOnce({
      ready: false,
      unavailableReason: "entry-not-found",
    });
    const replacement = { ...word2, id: "word-3" };
    const selectNext = vi.fn().mockResolvedValue(replacement);
    const controller = renderController({
      currentWord: null,
      selectNext,
      markUnavailable: vi.fn().mockResolvedValue(true),
    });

    await act(async () => {
      await controller.result.current.loadNextWord({
        trainingSessionId: "session-1",
      });
    });

    expect(controller.markUnavailable).toHaveBeenCalledWith({
      sessionId: "session-1",
      entryId: "word-3",
      cardTypeId: "word-to-definition",
      reason: "entry-not-found",
    });

    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(controller.setCurrentWord).toHaveBeenCalledWith(replacement);
    expect(controller.selectNext).toHaveBeenLastCalledWith(
      expect.objectContaining({
        trainingSessionId: "session-1",
        excludeCardKeys: ["word-3:word-to-definition"],
      }),
    );
  });

  test("background prefetch keeps rejected card keys excluded for the session", async () => {
    const selectNext = vi.fn().mockResolvedValue(word1);
    const controller = renderController({ currentWord: word2, selectNext });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "model-invalid",
      );
    });
    await act(async () => {
      await prepared.selectNext?.(
        "review",
        "word-due:word-to-definition",
      );
    });

    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        queueTurn: "review",
        excludeCardKeys: expect.arrayContaining([
          "word-2:word-to-definition",
          "word-due:word-to-definition",
        ]),
      }),
    );
  });

  test.each([
    ["session-complete", null, "session-complete"],
    ["database error", new Error("scheduler unavailable"), "selection-error"],
  ] as const)(
    "retry reaches a classified %s terminal outcome",
    async (_label, selectionResult, outcome) => {
      const selectNext = vi.fn(() =>
        selectionResult instanceof Error
          ? Promise.reject(selectionResult)
          : Promise.resolve(selectionResult),
      );
      const controller = renderController({ currentWord: word2, selectNext });

      act(() => {
        controller.result.current.reportCardLoadFailure(
          word2,
          "model-invalid",
        );
      });
      await act(async () => {
        await controller.result.current.retryCardLoadFailure();
      });

      expect(transitionTiming.finish).toHaveBeenCalledWith(
        "generated-transition",
        outcome,
      );
    },
  );

  test("a statement timeout retries selection without turning into empty", async () => {
    const timeout = Object.assign(
      new Error("canceling statement due to statement timeout"),
      { code: "57014" },
    );
    const selectNext = vi
      .fn()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(word2);
    const controller = renderController({ currentWord: null, selectNext });

    let firstOutcome: unknown;
    await act(async () => {
      firstOutcome = await controller.result.current.loadNextWord();
    });
    expect(firstOutcome).toBe("statement-timeout");
    expect(transitionTiming.finish).toHaveBeenCalledWith(
      "generated-transition",
      "statement-timeout",
    );
    expect(controller.result.current.usableCandidatesExhausted).toBe(false);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(null);

    let retryOutcome: unknown;
    await act(async () => {
      retryOutcome = await controller.result.current.loadNextWord();
    });
    expect(retryOutcome).toBe("loaded");
    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
  });

  test("a network failure remains distinct from a scheduler or terminal outcome", async () => {
    const selectNext = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const controller = renderController({ currentWord: null, selectNext });

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.loadNextWord();
    });

    expect(outcome).toBe("network-error");
    expect(controller.result.current.usableCandidatesExhausted).toBe(false);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(null);
    expect(transitionTiming.finish).toHaveBeenCalledWith(
      "generated-transition",
      "network-error",
    );
  });

  test("an aborted scheduler request has a distinct recoverable cancellation outcome", async () => {
    const selectNext = vi.fn().mockRejectedValue(
      new DOMException("The operation was aborted", "AbortError"),
    );
    const controller = renderController({ currentWord: null, selectNext });

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.loadNextWord();
    });

    expect(outcome).toBe("request-cancelled");
    expect(controller.result.current.usableCandidatesExhausted).toBe(false);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(null);
    expect(transitionTiming.finish).toHaveBeenCalledWith(
      "generated-transition",
      "request-cancelled",
    );
  });

  test("an initial successful empty result is an authoritative no-match", async () => {
    const controller = renderController({
      currentWord: null,
      selectNext: vi.fn().mockResolvedValue(null),
    });

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.loadNextWord();
    });

    expect(outcome).toBe("no-match");
    expect(controller.result.current.usableCandidatesExhausted).toBe(false);
    expect(transitionTiming.finish).toHaveBeenCalledWith(
      "generated-transition",
      "no-match",
    );
  });

  test("retrying after all usable candidates are exhausted exposes honest completion", async () => {
    const controller = renderController({
      currentWord: word2,
      selectNext: vi.fn().mockResolvedValue(null),
    });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "model-invalid",
      );
    });
    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.retryCardLoadFailure();
    });

    expect(outcome).toBe("session-complete");
    expect(controller.result.current.usableCandidatesExhausted).toBe(true);
    expect(controller.setCurrentWord).toHaveBeenCalledWith(null);
  });

  test("an accepted card followed by a successful empty selection completes the session", async () => {
    prepared.consume.mockReturnValue(null);
    const controller = renderController({
      currentWord: word2,
      selectNext: vi.fn().mockResolvedValue(null),
    });

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.acceptPlatformProgressAction({} as any);
    });

    expect(outcome).toBe("accepted-session-complete");
    expect(controller.result.current.usableCandidatesExhausted).toBe(true);
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(false);
    expect(transitionTiming.finish).toHaveBeenCalledWith(
      "transition-1",
      "session-complete",
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(null);
  });

  test("retry checks due reviews before declaring a new-card queue exhausted", async () => {
    const dueReview = { ...word1, id: "word-due", headword: "leren" };
    const selectNext = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(dueReview);
    const controller = renderController({ currentWord: word2, selectNext });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word2,
        "model-invalid",
      );
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(selectNext).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        queueTurn: "new",
        excludeCardKeys: ["word-2:word-to-definition"],
      }),
    );
    expect(selectNext).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        queueTurn: "auto",
        excludeCardKeys: ["word-2:word-to-definition"],
      }),
    );
    expect(controller.result.current.usableCandidatesExhausted).toBe(false);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(null);
    expect(controller.setCurrentWord).toHaveBeenCalledWith(dueReview);
    expect(transitionTiming.finish).not.toHaveBeenCalledWith(
      "generated-transition",
      "session-complete",
    );
  });

  test("rejected-card exclusions are scoped to the current session", async () => {
    const selectNext = vi.fn().mockResolvedValue(word1);
    const controller = renderController({ currentWord: word2, selectNext });

    act(() => {
      controller.result.current.reportCardLoadFailure(
        word1,
        "model-invalid",
      );
      controller.result.current.clearReviewedSession();
      controller.result.current.reportCardLoadFailure(
        word2,
        "model-invalid",
      );
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeCardKeys: ["word-2:word-to-definition"],
      }),
    );
  });

  test("a failed selected-card warmup is also recoverable through a fresh selection", async () => {
    const recoveredWord = { ...word1, id: "word-due", headword: "leren" };
    const selectNext = vi
      .fn()
      .mockResolvedValueOnce(word2)
      .mockResolvedValueOnce(recoveredWord);
    prepared.warm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const controller = renderController({ currentWord: word1, selectNext });

    await act(async () => {
      await controller.result.current.loadNextWord({
        transitionId: "failed-warmup",
      });
    });
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });

    expect(selectNext).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        excludeCardKeys: [],
      }),
    );
    expect(controller.setCurrentWord).toHaveBeenCalledWith(recoveredWord);
  });

  test("an accepted transition reports next-card unavailable when the next selection fails", async () => {
    prepared.consume.mockReturnValue(null);
    const controller = renderController({
      recoverLoadErrors: false,
      selectNext: vi.fn().mockRejectedValue(new Error("scheduler unavailable")),
    });

    let outcome: unknown;
    await act(async () => {
      outcome = await controller.result.current.acceptPlatformProgressAction({} as any);
    });

    expect(outcome).toBe("accepted-next-unavailable");
    expect(controller.result.current.loadError).toBe("scheduler unavailable");
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(true);
  });

  test("reset invalidates a slow on-demand completion and releases selection ownership", async () => {
    prepared.consume.mockReturnValue(null);
    const slowSelection = deferred<TrainingWord | null>();
    const selectNext = vi.fn(() => slowSelection.promise);
    const controller = renderController({ selectNext });

    let submission!: Promise<
      | "accepted-next-presented"
      | "accepted-session-complete"
      | "accepted-next-unavailable"
    >;
    act(() => {
      submission = controller.result.current.acceptPlatformProgressAction({} as any);
    });
    await waitFor(() => expect(selectNext).toHaveBeenCalledTimes(1));

    act(() => controller.result.current.resetFocusQueue());
    expect(prepared.reset).toHaveBeenCalled();
    await act(async () => slowSelection.resolve(word2));
    await submission;

    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(word2);
    expect(controller.result.current.loadingWord).toBe(false);
  });

  test("scope cancellation cannot resurrect accepted-transition recovery", async () => {
    prepared.consume.mockReturnValue(null);
    const slowSelection = deferred<TrainingWord | null>();
    const selectNext = vi.fn(() => slowSelection.promise);
    const controller = renderController({ selectNext });

    let accepted!: Promise<
      | "accepted-next-presented"
      | "accepted-session-complete"
      | "accepted-next-unavailable"
    >;
    act(() => {
      accepted = controller.result.current.acceptPlatformProgressAction({} as any);
    });
    await waitFor(() => expect(selectNext).toHaveBeenCalledTimes(1));

    act(() => controller.result.current.beginSessionScopeChange());
    await act(async () => slowSelection.resolve(word2));

    await expect(accepted).resolves.toBe("accepted-next-unavailable");
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(word2);
    expect(controller.result.current.acceptedTransitionLoadStalled).toBe(false);
    await expect(
      controller.result.current.retryAcceptedTransitionLoad(),
    ).resolves.toBe("skipped");
  });

  test("scope reset ignores a detached prefetched candidate that settles late", async () => {
    const readiness = deferred<boolean>();
    prepared.consume.mockReturnValue({
      forWordId: word1.id,
      forCardKey: "word-1:word-to-definition",
      queueTurn: "review",
      word: word2,
      v2Ready: readiness.promise,
      transitionId: "prefetch-transition",
    });
    const controller = renderController({ currentWord: word1 });

    try {
      let accepted!: Promise<
        | "accepted-next-presented"
        | "accepted-session-complete"
        | "accepted-next-unavailable"
      >;
      act(() => {
        accepted = controller.result.current.acceptPlatformProgressAction({} as any);
      });

      act(() => controller.result.current.beginSessionScopeChange());
      await act(async () => readiness.resolve(true));

      await expect(accepted).resolves.toBe("accepted-next-unavailable");
      expect(controller.setCurrentWord).not.toHaveBeenCalledWith(word2);
    } finally {
      readiness.resolve(true);
    }
  });

  test("scope-key replacement cancels the old selection and presents exactly one new-scope result", async () => {
    const oldSelection = deferred<TrainingWord | null>();
    const newSelection = deferred<TrainingWord | null>();
    const oldWord = { ...word2, id: "word-old", headword: "oud" };
    const selectNext = vi
      .fn<(request: TrainingTurnSelectionRequest) => Promise<TrainingWord | null>>()
      .mockImplementationOnce(() => oldSelection.promise)
      .mockImplementationOnce(() => newSelection.promise);
    const controller = renderController({ selectNext });

    let oldLoad!: Promise<string>;
    act(() => {
      oldLoad = controller.result.current.loadNextWord({
        scenario: "old-scope",
      });
    });
    await waitFor(() => expect(selectNext).toHaveBeenCalledTimes(1));

    act(() => {
      controller.result.current.beginSessionScopeChange();
      controller.rerender({
        sessionScopeKey: "new-scope",
        currentWord: word1,
      });
    });
    act(() => {
      void controller.result.current.loadNextWord();
    });
    await waitFor(() => expect(selectNext).toHaveBeenCalledTimes(2));

    await act(async () => newSelection.resolve(word2));
    await act(async () => oldSelection.resolve(oldWord));
    await expect(oldLoad).resolves.toBe("skipped");
    expect(transitionTiming.finish).toHaveBeenCalledWith(
      expect.any(String),
      "cancelled",
    );

    expect(controller.setCurrentWord).toHaveBeenCalledWith(word2);
    expect(controller.setCurrentWord).not.toHaveBeenCalledWith(oldWord);
  });

  test("scope replacement explicitly clears the previous session id", async () => {
    const selectNext = vi.fn().mockResolvedValue(word2);
    const controller = renderController({ selectNext });

    await act(async () => {
      await controller.result.current.replaceSessionScopeAndLoad({
        scenario: "new-scope",
      });
    });

    expect(selectNext).toHaveBeenCalledWith(
      expect.objectContaining({
        scenario: "new-scope",
        trainingSessionId: null,
      }),
    );
  });

  test("does not resurrect the previous session when a replacement warmup fails", async () => {
    const markUnavailable = vi.fn().mockResolvedValue(true);
    const selectNext = vi.fn().mockResolvedValue(word2);
    const controller = renderController({
      selectNext,
      trainingSessionId: "old-session",
      markUnavailable,
    });

    await act(async () => {
      await controller.result.current.loadNextWord({
        trainingSessionId: null,
      });
    });
    await act(async () => {
      await controller.result.current.reportCardLoadFailure(
        word2,
        "entry-not-found",
        null,
      );
    });

    expect(markUnavailable).not.toHaveBeenCalled();
    await act(async () => {
      await controller.result.current.retryCardLoadFailure();
    });
    expect(selectNext).toHaveBeenLastCalledWith(
      expect.objectContaining({ trainingSessionId: null }),
    );
  });

  test("override identity uses the presented mode and clears its notice after review", async () => {
    prepared.consume.mockReturnValue(null);
    const overrideWord = {
      ...word2,
      mode: "listen-recognize" as const,
    };
    const controller = renderController({
      lookupOverride: vi.fn().mockResolvedValue(overrideWord),
    });

    act(() => controller.result.current.requestNextCardOverride(overrideWord.id));
    await act(async () => {
      await controller.result.current.loadNextWord();
    });
    expect(controller.setCurrentWord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: overrideWord.id,
        mode: "word-to-definition",
      }),
    );

    controller.rerender({
      sessionScopeKey: "default",
      currentWord: { ...overrideWord, mode: "word-to-definition" },
    });
    await act(async () => {
      await controller.result.current.acceptPlatformProgressAction({} as any);
    });

    expect(controller.result.current.nextCardOverrideNotice).toBeNull();
  });
  test.each([true, false])("late unavailable mark (%s) cannot overwrite replacement rejection state", async (marked) => {
    const oldMark = deferred<boolean>(), newMark = deferred<boolean>();
    const markUnavailable = vi.fn().mockReturnValueOnce(oldMark.promise).mockReturnValueOnce(newMark.promise);
    const controller = renderController({trainingSessionId:"old-run",markUnavailable});
    let oldReport!: Promise<boolean>, newReport!: Promise<boolean>;
    act(()=>{oldReport=controller.result.current.reportCardLoadFailure(word1,"model-invalid");});
    act(()=>controller.result.current.beginSessionScopeChange());
    act(()=>{newReport=controller.result.current.reportCardLoadFailure(word2,"model-invalid","new-run");});
    await act(async()=>{oldMark.resolve(marked);await oldReport;});
    let retry!: Promise<unknown>;
    act(()=>{retry=controller.result.current.retryCardLoadFailure();});
    expect(controller.selectNext).not.toHaveBeenCalled();
    await act(async()=>{newMark.resolve(true);await newReport;await retry;});
    expect(controller.selectNext).toHaveBeenLastCalledWith(expect.objectContaining({
      trainingSessionId:"new-run",excludeCardKeys:["word-2:word-to-definition"],
    }));
  });

  test.each([true, false])("retry waiting on old mark (%s) cannot load after explicit replacement", async (marked) => {
    const mark=deferred<boolean>();
    const controller=renderController({trainingSessionId:"old-run",markUnavailable:()=>mark.promise});
    let report!:Promise<boolean>,retry!:Promise<unknown>;
    act(()=>{report=controller.result.current.reportCardLoadFailure(word1,"model-invalid");});
    act(()=>{retry=controller.result.current.retryCardLoadFailure();});
    act(()=>controller.result.current.beginSessionScopeChange());
    await act(async()=>{mark.resolve(marked);await report;await retry;});
    expect(controller.selectNext).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
    expect(controller.result.current.usableCandidatesExhausted).toBe(false);
  });

  test("scope identity replacement cancels waiting Retry without an explicit reset call",async()=>{
    const mark=deferred<boolean>();
    const controller=renderController({trainingSessionId:"old-run",markUnavailable:()=>mark.promise});
    let report!:Promise<boolean>,retry!:Promise<unknown>;
    act(()=>{report=controller.result.current.reportCardLoadFailure(word1,"model-invalid");retry=controller.result.current.retryCardLoadFailure();});
    controller.rerender({sessionScopeKey:"replacement",currentWord:word2});
    await act(async()=>{mark.resolve(true);await report;await retry;});
    expect(controller.selectNext).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
  });

  test("unmount cancels a Retry waiting on unavailable mark",async()=>{
    const mark=deferred<boolean>();
    const controller=renderController({trainingSessionId:"old-run",markUnavailable:()=>mark.promise});
    let report!:Promise<boolean>,retry!:Promise<unknown>;
    act(()=>{report=controller.result.current.reportCardLoadFailure(word1,"model-invalid");retry=controller.result.current.retryCardLoadFailure();});
    controller.unmount();
    await act(async()=>{mark.resolve(true);await report;await retry;});
    expect(controller.selectNext).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
  });

  test("accepted action cannot start old fallback selection after its unavailable mark settles",async()=>{
    const mark=deferred<boolean>();
    prepared.candidate={forWordId:word1.id,forCardKey:"word-1:word-to-definition",queueTurn:"new",word:word2,
      v2Ready:Promise.resolve({ready:false,unavailableReason:"model-invalid"}),transitionId:"accepted-old"};
    const controller=renderController({trainingSessionId:"old-run",markUnavailable:()=>mark.promise});
    let accepted!:Promise<unknown>;
    act(()=>{accepted=controller.result.current.acceptPlatformProgressAction({} as any);});
    await waitFor(()=>expect(controller.markUnavailable).toHaveBeenCalledOnce());
    act(()=>controller.result.current.beginSessionScopeChange());
    await act(async()=>{mark.resolve(true);await accepted;});
    expect(controller.selectNext).not.toHaveBeenCalled();
    expect(controller.setCurrentWord).not.toHaveBeenCalled();
  });

});
