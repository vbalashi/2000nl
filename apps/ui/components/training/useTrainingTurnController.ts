"use client";
import {localizedSection,formatMessage} from "@/lib/i18n/catalog";
import { signalOnboarding } from "@/lib/onboarding/signals";
import type {InterfaceLanguage} from "@/lib/i18n/registry";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTrainingOperationScope } from "./useTrainingOperationScope";
import type { TrainingOperation } from "@/lib/training/trainingOperationScope";
import { trainingDebug } from "@/lib/trainingDebug";
import { clearPlatformV2TrainingClientCaches } from "@/lib/platform/platformV2TrainingClient";
import { buildPlatformV2TrainingActionRequest, type PlatformV2TrainingActionCapability } from "@/lib/platform/platformV2TrainingActionClient";
import {
  hasPendingTrainingGrade,
  type TrainingGradeDelivery,
} from "@/lib/training/trainingGradeOutbox";
import { useQueuedTrainingGradeTransition } from "./useQueuedTrainingGradeTransition";
import {
  beginTrainingUserTransition,
  createTrainingTransitionId,
  finishTrainingUserTransition,
  markTrainingEntryPresentationStarted,
  measureTrainingTransitionStage,
  recordTrainingEntryTerminalFailure,
  recordTrainingTransitionTiming,
  claimTrainingEntryPresentation,
} from "@/lib/training/trainingTransitionTiming";
import {
  generateReviewTurnId,
  getTrainingCardKey,
  getNextQueueTransition,
} from "@/lib/training/trainingQueue";
import type {
  CardFilter,
  QueueTurn,
  TrainingFocusFilter,
  TrainingMode,
  TrainingWord,
  WordListType,
} from "@/lib/types";
import {
  isTrainingSessionUnavailableError,
  type TrainingSessionUnavailableReason,
} from "@/lib/training/selectionService";
import {
  usePreparedNextTrainingTurn,
  type PreparedNextTrainingTurn,
  type PreparedWordContextTrainingCard,
  type ReservedTrainingCard,
  type TrainingWarmResult,
} from "./v2/usePreparedNextTrainingTurn";
import type { TrainingCardReservation } from "./v2/useCurrentTrainingCard";
import type { TrainingCardSwipeCommitOutcome } from "./v2/useTrainingCardSwipeSurface";
import type {
  TrainingTurnSelectionPort,
  TrainingTurnSelectionRequest,
} from "./useTrainingTurnSelectionPort";
import {
  TrainingSelectionFailure,
  normalizeTrainingSelectionFailure,
} from "@/lib/training/trainingSelectionFailure";
import {
  isTrainingLoadFailure,
  trainingSelectionFailureOutcome,
  type LoadNextTrainingTurnResult,
  type TrainingEmptySelectionOutcome,
  type TrainingSelectionLoadFailure,
} from "@/lib/training/trainingSelectionOutcome";

export type LoadNextTrainingTurnRequest = Omit<
  TrainingTurnSelectionRequest,
  "queueTurn"
> & {
  queueTurn?: QueueTurn;
  transitionId?: string;
  fallbackQueueTurnOnEmpty?: QueueTurn;
  emptyOutcome?: TrainingEmptySelectionOutcome;
};

type AcceptedCardTransition = {
  word: TrainingWord;
  wordMode: TrainingMode;
  trainingSessionId: string | null;
  currentCardKey: string;
  selectionOperation: TrainingOperation;
  recoveryOperation: TrainingOperation;
  turnIdForReview: string | null;
  isNextCardOverride: boolean;
  nextQueueTurn: QueueTurn;
  prefetched: PreparedNextTrainingTurn | null;
  transitionId: string;
};

export type ReservedTrainingPresentation = ReservedTrainingCard & TrainingCardReservation & {
  acknowledged?: boolean;
};

type OptimisticAdvance = {
  expiresAt: string;
  operation: TrainingOperation;
  queue: ReturnType<typeof getNextQueueTransition>;
};

type Inputs = {
  interfaceLanguage?: InterfaceLanguage;
  enableOneAhead?: boolean;
  limitSpeculation?: boolean;
  wordInContext?: boolean;
  currentDisplayAcknowledged?: boolean;
  userId: string;
  currentWord: TrainingWord | null;
  setCurrentWord: (word: TrainingWord | null) => void;
  enabledModes: TrainingMode[];
  contentLanguageCode: string;
  translationTargetLanguageCode: string | null;
  cardFilter: CardFilter;
  newReviewRatio: number;
  recoverLoadErrors: boolean;
  focusFilter: TrainingFocusFilter;
  sessionPlannedTotal?: number | null;
  sessionConsumedCardKeys?: string[];
  sessionCompletedActions?: number;
  trainingSessionId?: string | null;
  sessionScopeKey: string;
  selection: TrainingTurnSelectionPort;
  refreshAfterAccepted: (input: {
    statsLabel: string;
    sessionComplete?: boolean;
  }) => Promise<void>;
  onSessionCardAccepted?: (cardKey: string) => void;
};

const EMPTY_SESSION_CARD_KEYS: string[] = [];

const unavailableReasonForFailure = (
  failure: string,
): TrainingSessionUnavailableReason | null => {
  switch (failure) {
    case "entry-not-found":
    case "projection-missing":
    case "model-invalid":
    case "direct-example-missing":
    case "reverse-definition-missing":
      return failure;
    default:
      return null;
  }
};

const isTrainingWarmReady = (result: TrainingWarmResult): boolean =>
  result === true;

const trainingWarmFailure = (result: TrainingWarmResult): string =>
  typeof result === "object" ? result.unavailableReason : "platform-v2-lookup-failed";

export function useTrainingTurnController(input: Inputs) {
  const {
    userId,
    enableOneAhead = false,
    limitSpeculation = false,
    wordInContext = false,
    currentDisplayAcknowledged = false,
    interfaceLanguage = "en",
    currentWord,
    setCurrentWord,
    enabledModes,
    contentLanguageCode,
    translationTargetLanguageCode,
    cardFilter,
    newReviewRatio,
    recoverLoadErrors,
    focusFilter,
    sessionPlannedTotal = null,
    sessionConsumedCardKeys = EMPTY_SESSION_CARD_KEYS,
    sessionCompletedActions,
    trainingSessionId = null,
    sessionScopeKey,
    selection,
    refreshAfterAccepted,
    onSessionCardAccepted,
  } = input;
  const [loadingWord, setLoadingWord] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acceptedTransitionLoadStalled, setAcceptedTransitionLoadStalled] =
    useState(false);
  const acceptedTransitionRetryRef = useRef<{
    queueTurn: QueueTurn;
    excludeCardKeys: string[];
    emptyOutcome: "session-complete";
  } | null>(null);
  const [usableCandidatesExhausted, setUsableCandidatesExhausted] =
    useState(false);
  const [overrideNotice, setNextCardOverrideNotice] = useState<
    {key: "failed"|"loaded"|"unavailable"|"queued"; word?: string} | null
  >(null);
  const nextCardOverrideNotice = overrideNotice
    ? formatMessage(localizedSection("overrideNotices")[interfaceLanguage][overrideNotice.key], {word:overrideNotice.word??""})
    : null;
  const [queueTurn, setQueueTurn] = useState<QueueTurn>("new");
  const [reviewCounter, setReviewCounter] = useState(0);
  const [currentPresentationId, setCurrentPresentationId] = useState<
    string | null
  >(null);
  const [reservation, setReservedPresentation] = useState<ReservedTrainingPresentation | null>(null);
  const reservedPresentation = reservation?.userId === userId && reservation.sessionId === trainingSessionId
    ? reservation : null;
  const [preparedWordContext, setPreparedWordContext] = useState<PreparedWordContextTrainingCard | null>(null);
  const [queuedGradeError, setQueuedGradeError] = useState<string | null>(null);
  useLayoutEffect(() => {
    const contextMatches = (context: PreparedWordContextTrainingCard) => context.userId === userId &&
      context.sessionId === trainingSessionId && context.contentLanguageCode === contentLanguageCode &&
      context.translationTargetLanguageCode === translationTargetLanguageCode;
    setPreparedWordContext(current => current && contextMatches(current) ? current : null);
    // The permit binds the entry, direction and revisions. A language change
    // discards the associated text while the existing grade still owns it.
    setReservedPresentation(current => {
      if (current?.userId !== userId || current.sessionId !== trainingSessionId) return null;
      return current.wordContext && !contextMatches(current.wordContext) ? { ...current, wordContext: undefined } : current;
    });
  }, [userId, trainingSessionId, contentLanguageCode, translationTargetLanguageCode]);
  const [recoverAfterSelection, setRecoverAfterSelection] = useState<{
    runId: string;
    previousKeys: string[];
    reload: boolean;
    transitionId?: string;
    accepted: boolean;
    acceptedContextAction?: "start-learning" | "review-card";
  } | null>(null);
  const actionLoadingRef = useRef(false);
  const loadingInProgressRef = useRef(false);
  const operations = useTrainingOperationScope(userId);
  const componentMountedRef = useRef(true);
  const sessionScopeKeyRef = useRef(sessionScopeKey);
  const currentTurnIdRef = useRef<string | null>(null);
  const reviewedCardKeysRef = useRef<Set<string>>(new Set());
  const completedActionCountRef = useRef(
    sessionCompletedActions ?? sessionConsumedCardKeys.length,
  );
  const rejectedCardKeysRef = useRef<Set<string>>(new Set());
  const cardFailureRef = useRef<{
    cardKey: string;
    word: TrainingWord;
    failure: string;
    reason: TrainingSessionUnavailableReason | null;
    trainingSessionId: string | null;
  } | null>(null);
  const unavailableMarkPromiseRef = useRef<Promise<boolean> | null>(null);
  const nextCardOverrideWordIdRef = useRef<string | null>(null);
  const nextCardOverrideActiveKeyRef = useRef<string | null>(null);

  useEffect(() => {
    reviewedCardKeysRef.current = new Set(sessionConsumedCardKeys);
    completedActionCountRef.current =
      sessionCompletedActions ?? sessionConsumedCardKeys.length;
  }, [sessionCompletedActions, sessionConsumedCardKeys, sessionScopeKey]);

  const clearAcceptedTransitionRecovery = useCallback(() => {
    acceptedTransitionRetryRef.current = null;
    setAcceptedTransitionLoadStalled(false);
  }, []);

  const currentMode =
    currentWord?.mode ?? enabledModes[0] ?? "word-to-definition";

  const presentWord = useCallback(
    (word: TrainingWord | null, transitionId?: string, reserved?: ReservedTrainingPresentation,
      context?: PreparedWordContextTrainingCard | null) => {
      clearAcceptedTransitionRecovery();
      setReservedPresentation(reserved ?? null);
      setPreparedWordContext(context ?? null);
      if (word) {
        if (transitionId) claimTrainingEntryPresentation(word.id, transitionId);
        else markTrainingEntryPresentationStarted(word.id);
      }
      const presentationId = word ? generateReviewTurnId() : null;
      currentTurnIdRef.current = presentationId;
      setCurrentPresentationId(presentationId);
      setCurrentWord(word);
    },
    [clearAcceptedTransitionRecovery, setCurrentWord],
  );

  const selectPreparedCandidate = useCallback(
    (predictedQueueTurn: QueueTurn, currentCardKey: string) =>
      selection.selectNext({
        queueTurn: predictedQueueTurn,
        excludeCardKeys: [
          ...new Set([
            ...reviewedCardKeysRef.current,
            ...rejectedCardKeysRef.current,
            currentCardKey,
          ]),
        ],
      }),
    [selection],
  );

  const {
    warmWord,
    refreshForCard: refreshPreparedNextTurn,
    revalidateAfterCommit: revalidatePreparedAfterCommit,
    consumeForCard: consumePreparedNextTurn,
    peekReservation,
    reset: resetPreparedNextTurn,
    nextTransitionId,
  } = usePreparedNextTrainingTurn({
    cacheOwnerId: userId,
    reserveSessionId: enableOneAhead && !limitSpeculation && currentDisplayAcknowledged ? trainingSessionId ?? undefined : undefined,
    paused: limitSpeculation || Boolean(reservedPresentation && !reservedPresentation.acknowledged) ||
      Boolean(wordInContext && enableOneAhead && !currentDisplayAcknowledged),
    wordInContext,
    currentWord,
    currentMode,
    enabledModes,
    contentLanguageCode,
    translationTargetLanguageCode,
    queueTurn,
    cardFilter,
    reviewCounter,
    newReviewRatio,
    selectNext: selectPreparedCandidate,
  });

  const { queue: queueGrade, resetPresentation: resetGradePresentation, retryDelivery } =
    useQueuedTrainingGradeTransition({
      userId,
      sessionId: trainingSessionId,
      enabled: enableOneAhead || limitSpeculation,
      onReceipt: settleQueuedGrade,
    });

  const clearReviewedSession = useCallback(() => {
    operations.cancel("recovery");
    reviewedCardKeysRef.current.clear();
    rejectedCardKeysRef.current.clear();
    cardFailureRef.current = null;
    unavailableMarkPromiseRef.current = null;
    setUsableCandidatesExhausted(false);
    resetGradePresentation();
    setRecoverAfterSelection(null);
    setReservedPresentation(null);
    setPreparedWordContext(null);
    setQueuedGradeError(null);
    clearAcceptedTransitionRecovery();
  }, [clearAcceptedTransitionRecovery, operations, resetGradePresentation]);

  const cancelActiveSelection = useCallback(() => {
    operations.cancel("recovery");
    operations.cancel("selection");
    loadingInProgressRef.current = false;
    setLoadingWord(false);
  }, [operations]);

  const resetFocusQueue = useCallback(() => {
    clearReviewedSession();
    cancelActiveSelection();
    resetPreparedNextTurn();
    setQueueTurn("new");
    setReviewCounter(0);
  }, [cancelActiveSelection, clearReviewedSession, resetPreparedNextTurn]);

  const beginSessionScopeChange = useCallback(() => {
    clearReviewedSession();
    cancelActiveSelection();
    resetPreparedNextTurn();
  }, [cancelActiveSelection, clearReviewedSession, resetPreparedNextTurn]);

  const resetQueueForFilter = useCallback((nextFilter: CardFilter) => {
    if (nextFilter !== "both") return;
    setQueueTurn("new");
    setReviewCounter(0);
  }, []);

  useEffect(() => {
    const reviewed = reviewedCardKeysRef.current;
    const rejected = rejectedCardKeysRef.current;
    componentMountedRef.current = true;
    return () => {
      componentMountedRef.current = false;
      reviewed.clear();
      rejected.clear();
      cardFailureRef.current = null;
      unavailableMarkPromiseRef.current = null;
    };
  }, []);

  useEffect(
    () => () => clearPlatformV2TrainingClientCaches(userId),
    [userId],
  );

  const presentPreparedCandidate = useCallback(
    (word: TrainingWord, transitionId?: string, context?: PreparedWordContextTrainingCard | null) => {
      setLoadingWord(false);
      presentWord(word, transitionId, undefined, context);
    },
    [presentWord],
  );

  const rememberRejectedCard = useCallback(
    (
      word: TrainingWord,
      failure: string,
      sessionId: string | null = trainingSessionId,
    ) => {
      // Lookup readiness does not guarantee that the selected card is
      // renderable (for example, a reverse card can lack a definition).
      const mode = word.mode ?? enabledModes[0] ?? "word-to-definition";
      const cardKey = getTrainingCardKey(word, mode);
      rejectedCardKeysRef.current.add(cardKey);
      cardFailureRef.current = {
        cardKey,
        word,
        failure,
        reason: unavailableReasonForFailure(failure),
        trainingSessionId: sessionId,
      };
      recordTrainingEntryTerminalFailure(word.id, failure);
    },
    [enabledModes, trainingSessionId],
  );

  const reportCardLoadFailure = useCallback(
    async (
      word: TrainingWord,
      failure: string,
      sessionIdOverride?: string | null,
    ): Promise<boolean> => {
      const mode = word.mode ?? enabledModes[0] ?? "word-to-definition";
      const cardKey = getTrainingCardKey(word, mode);
      const reason = unavailableReasonForFailure(failure);
      const effectiveSessionId =
        sessionIdOverride === undefined ? trainingSessionId : sessionIdOverride;
      if (
        cardFailureRef.current?.cardKey === cardKey &&
        cardFailureRef.current.failure === failure &&
        (cardFailureRef.current.reason === null ||
          unavailableMarkPromiseRef.current !== null)
      ) {
        return unavailableMarkPromiseRef.current
          ? unavailableMarkPromiseRef.current
          : false;
      }
      const recoveryOperation = operations.capture("recovery");
      const failureState = {cardKey, word, failure, reason, trainingSessionId: effectiveSessionId};
      cardFailureRef.current = failureState;
      if (!reason || !effectiveSessionId || !selection.markUnavailable) {
        if (reason) rememberRejectedCard(word, failure, effectiveSessionId);
        return false;
      }

      const markPromise = selection
        .markUnavailable({
          sessionId: effectiveSessionId,
          entryId: word.id,
          cardTypeId: mode,
          reason,
        })
        .catch(() => false);
      unavailableMarkPromiseRef.current = markPromise;
      const marked = await markPromise;
      if (!componentMountedRef.current || !recoveryOperation.isCurrent() ||
          cardFailureRef.current !== failureState || unavailableMarkPromiseRef.current !== markPromise) return false;
      if (marked) {
        rejectedCardKeysRef.current.add(cardKey);
        recordTrainingEntryTerminalFailure(word.id, failure);
      } else unavailableMarkPromiseRef.current = null;
      return marked;
    },
    [enabledModes, rememberRejectedCard, selection, trainingSessionId, operations],
  );

  const loadNextWord = useCallback(
    async ({
      excludeWordIds = [],
      queueTurn: requestedQueueTurn,
      transitionId = createTrainingTransitionId(),
      fallbackQueueTurnOnEmpty,
      emptyOutcome = "no-match",
      ...request
    }: LoadNextTrainingTurnRequest = {}): Promise<LoadNextTrainingTurnResult> => {
      if (loadingInProgressRef.current) {
        trainingDebug.log(
          "%c loadNextWord skipped (already loading)",
          "color: #f59e0b",
        );
        finishTrainingUserTransition(transitionId, "skipped");
        return "skipped";
      }

      loadingInProgressRef.current = true;
      const operation = operations.begin("selection");
      const isCurrentLoad = () => componentMountedRef.current && operation.isCurrent();
      setLoadingWord(true);
      setUsableCandidatesExhausted(false);
      setLoadError(null);
      const effectiveTrainingSessionId =
        request.trainingSessionId === undefined
          ? trainingSessionId
          : request.trainingSessionId;
      try {
        const overrideWordId = nextCardOverrideWordIdRef.current;
        if (overrideWordId) {
          nextCardOverrideWordIdRef.current = null;
          const overrideWord = await selection.lookupOverride(overrideWordId);
          if (!isCurrentLoad()) {
            finishTrainingUserTransition(transitionId, "cancelled");
            return "skipped";
          }
          if (overrideWord) {
            const mode = currentWord?.mode ?? enabledModes[0] ?? "word-to-definition";
            const preparedOverrideWord: TrainingWord = {
              ...overrideWord,
              mode,
              debugStats: { source: "next-card-override", mode },
            };
            nextCardOverrideActiveKeyRef.current = getTrainingCardKey(
              preparedOverrideWord,
              mode,
            );
            const overrideWarmResult = await warmWord(
              preparedOverrideWord,
              undefined,
              transitionId,
            );
            if (!isCurrentLoad()) {
              finishTrainingUserTransition(transitionId, "cancelled");
              return "skipped";
            }
            if (!isTrainingWarmReady(overrideWarmResult)) {
              await reportCardLoadFailure(
                preparedOverrideWord,
                trainingWarmFailure(overrideWarmResult),
                effectiveTrainingSessionId,
              );
              if (!isCurrentLoad()) {
                finishTrainingUserTransition(transitionId, "cancelled");
                return "skipped";
              }
              nextCardOverrideActiveKeyRef.current = null;
              setNextCardOverrideNotice(
                {key:"failed"},
              );
              setLoadError("platform_v2_lookup_failed");
              finishTrainingUserTransition(
                transitionId,
                "error-platform-v2-lookup-failed",
              );
              return "card-lookup-error";
            }
            presentWord(preparedOverrideWord, transitionId);
            setNextCardOverrideNotice(
              {key:"loaded",word:overrideWord.headword},
            );
            return "loaded";
          }
          setNextCardOverrideNotice(
            {key:"unavailable"},
          );
        }

        const selectForQueueTurn = async (selectionQueueTurn: QueueTurn) => {
          const selectionRequest = {
            ...request,
            excludeWordIds,
            excludeCardKeys: [
              ...new Set([
                ...rejectedCardKeysRef.current,
                ...(request.excludeCardKeys ?? []),
              ]),
            ],
            queueTurn: selectionQueueTurn,
          };

          // The session selector is read-only. If it reports a permanent
          // access/projection failure, retire that member through the explicit
          // mutation boundary and ask the selector for the next member. Do
          // not use a fixed attempt cap: `all-due-today` sessions can
          // legitimately contain more than 64 members. A repeated
          // diagnostic is the real safety boundary; it means the server did
          // not advance after a successful retirement and retrying would
          // loop forever.
          const reconciledDiagnostics = new Set<string>();
          for (;;) {
            try {
              return await measureTrainingTransitionStage(
                transitionId,
                "next-card.selection",
                () => selection.selectNext(selectionRequest),
                (selected) => (selected ? "ready" : "empty"),
              );
            } catch (cause) {
              if (!isCurrentLoad()) return null;
              if (!isTrainingSessionUnavailableError(cause)) {
                throw normalizeTrainingSelectionFailure(cause);
              }
              const diagnostic = cause.diagnostic;
              if (
                !effectiveTrainingSessionId ||
                !selection.markUnavailable ||
                diagnostic.trainingSessionId !== effectiveTrainingSessionId
              ) {
                throw cause;
              }
              const diagnosticKey = [
                diagnostic.trainingSessionId,
                diagnostic.trainingSessionOrdinal,
                diagnostic.entryId,
                diagnostic.cardTypeId,
                diagnostic.reason,
              ].join(":");
              if (reconciledDiagnostics.has(diagnosticKey)) {
                throw new Error("training_session_unavailable_reconciliation_stalled");
              }
              const marked = await selection.markUnavailable({
                sessionId: effectiveTrainingSessionId,
                entryId: diagnostic.entryId,
                cardTypeId: diagnostic.cardTypeId,
                reason: diagnostic.reason,
              });
              if (!isCurrentLoad()) return null;
              if (!marked) throw cause;
              reconciledDiagnostics.add(diagnosticKey);
            }
          }
        };
        const primaryQueueTurn = requestedQueueTurn ?? queueTurn;
        let nextWord = await selectForQueueTurn(primaryQueueTurn);
        if (!isCurrentLoad()) {
          finishTrainingUserTransition(transitionId, "cancelled");
          return "skipped";
        }
        if (
          !nextWord &&
          fallbackQueueTurnOnEmpty &&
          fallbackQueueTurnOnEmpty !== primaryQueueTurn
        ) {
          nextWord = await selectForQueueTurn(fallbackQueueTurnOnEmpty);
        }
        if (!isCurrentLoad()) {
          finishTrainingUserTransition(transitionId, "cancelled");
          return "skipped";
        }
        if (!nextWord) {
          presentWord(null);
          setUsableCandidatesExhausted(emptyOutcome === "session-complete");
          finishTrainingUserTransition(transitionId, emptyOutcome);
          return emptyOutcome;
        }

        const warmResult = await warmWord(nextWord, undefined, transitionId);
        if (!isCurrentLoad()) {
          finishTrainingUserTransition(transitionId, "cancelled");
          return "skipped";
        }
        if (!isTrainingWarmReady(warmResult)) {
          await reportCardLoadFailure(
            nextWord,
            trainingWarmFailure(warmResult),
            effectiveTrainingSessionId,
          );
          if (!isCurrentLoad()) {
            finishTrainingUserTransition(transitionId, "cancelled");
            return "skipped";
          }
          setLoadError("platform_v2_lookup_failed");
          finishTrainingUserTransition(
            transitionId,
            "error-platform-v2-lookup-failed",
          );
          return "card-lookup-error";
        }
        presentWord(nextWord, transitionId);
        return "loaded";
      } catch (cause) {
        if (!isCurrentLoad()) {
          finishTrainingUserTransition(transitionId, "cancelled");
          return "skipped";
        }
        const outcome: TrainingSelectionLoadFailure | "error" =
          cause instanceof TrainingSelectionFailure
            ? trainingSelectionFailureOutcome(cause.kind)
            : "error";
        finishTrainingUserTransition(transitionId, outcome);
        if (!recoverLoadErrors) throw cause;
        setLoadError(
          cause instanceof Error ? cause.message : "training_load_failed",
        );
        return outcome;
      } finally {
        if (isCurrentLoad()) {
          loadingInProgressRef.current = false;
          setLoadingWord(false);
        }
      }
    },
    [
      currentWord?.mode,
      enabledModes,
      presentWord,
      queueTurn,
      recoverLoadErrors,
      reportCardLoadFailure,
      operations,
      selection,
      trainingSessionId,
      warmWord,
    ],
  );

  const retryCardLoadFailure = useCallback(async () => {
    const failure = cardFailureRef.current;
    if (!failure || !componentMountedRef.current) return "skipped" as const;
    const recoveryOperation = operations.capture("recovery");
    const isCurrentRecovery = () => componentMountedRef.current &&
      recoveryOperation.isCurrent() && cardFailureRef.current === failure;
    const effectiveTrainingSessionId =
      failure.trainingSessionId === null
        ? null
        : failure.trainingSessionId ?? trainingSessionId;
    let markedUnavailable = !failure.reason || !effectiveTrainingSessionId;
    if (
      failure.reason &&
      effectiveTrainingSessionId &&
      unavailableMarkPromiseRef.current
    ) {
      markedUnavailable = await unavailableMarkPromiseRef.current;
    }
    if (!isCurrentRecovery()) return "skipped" as const;
    // Recovery returns ownership to the authoritative scheduler instead of
    // repeatedly fetching the same unusable presentation candidate.
    resetPreparedNextTurn();
    const transitionId = createTrainingTransitionId();
    beginTrainingUserTransition(transitionId, "retry");
    const result = await loadNextWord({
      transitionId,
      queueTurn,
      trainingSessionId: effectiveTrainingSessionId,
      fallbackQueueTurnOnEmpty: queueTurn === "auto" ? undefined : "auto",
      emptyOutcome: "session-complete",
      excludeCardKeys: [
        ...reviewedCardKeysRef.current,
        ...(markedUnavailable ? rejectedCardKeysRef.current : []),
      ],
    });
    if (result === "loaded" && isCurrentRecovery()) {
      cardFailureRef.current = null;
      unavailableMarkPromiseRef.current = null;
    }
    return result;
  }, [loadNextWord, queueTurn, resetPreparedNextTurn, trainingSessionId, operations]);

  const replaceSessionScopeAndLoad = useCallback(
    (request: LoadNextTrainingTurnRequest) => {
      beginSessionScopeChange();
      // The replacement request must not inherit the previous render's
      // session id through the selection port's closure. A new server-latched
      // session is created by the next explicit session start; this load is
      // intentionally unscoped until then.
      return loadNextWord({ ...request, trainingSessionId: null });
    },
    [beginSessionScopeChange, loadNextWord],
  );

  useLayoutEffect(() => {
    if (sessionScopeKeyRef.current === sessionScopeKey) return;
    sessionScopeKeyRef.current = sessionScopeKey;
    clearReviewedSession();
  }, [clearReviewedSession, sessionScopeKey]);

  const requestNextCardOverride = useCallback(
    (wordId: string, announce = true) => {
      nextCardOverrideWordIdRef.current = wordId;
      if (announce) {
        setNextCardOverrideNotice({key:"queued"});
      }
    },
    [],
  );

  const recordAcceptedCard = useCallback((cardKey: string) => {
    if (reviewedCardKeysRef.current.has(cardKey)) return false;
    reviewedCardKeysRef.current.add(cardKey);
    completedActionCountRef.current += 1;
    onSessionCardAccepted?.(cardKey);
    return true;
  }, [onSessionCardAccepted]);

  const beginAcceptedCardTransition = useCallback((actionTransitionId?: string) => {
    if (!currentWord) return null;
    setQueuedGradeError(null);
    const wordMode = currentWord.mode ?? enabledModes[0] ?? "word-to-definition";
    const currentCardKey = getTrainingCardKey(currentWord, wordMode);
    const turnIdForReview = currentTurnIdRef.current;
    const queue = getNextQueueTransition({
      cardFilter,
      queueTurn,
      reviewCounter,
      newReviewRatio,
    });
    setQueueTurn(queue.queueTurn);
    setReviewCounter(queue.reviewCounter);
    recordAcceptedCard(currentCardKey);
    const prefetched = limitSpeculation ? null : consumePreparedNextTurn(currentCardKey);
    const transitionId =
      actionTransitionId ?? prefetched?.transitionId ?? nextTransitionId ?? createTrainingTransitionId();
    recordTrainingTransitionTiming({
      transitionId,
      stage: "next-card.prefetch",
      durationMs: 0,
      outcome: prefetched ? "accepted-hit" : "accepted-miss",
    });
    if (prefetched && !prefetched.v2Ready && !prefetched.wordContextReady) {
      presentPreparedCandidate(prefetched.word, transitionId);
    }
    return {
      word: currentWord,
      wordMode,
      trainingSessionId,
      currentCardKey,
      selectionOperation: operations.capture("selection"),
      recoveryOperation: operations.capture("recovery"),
      turnIdForReview,
      isNextCardOverride:
        nextCardOverrideActiveKeyRef.current === currentCardKey,
      nextQueueTurn: queue.queueTurn,
      prefetched,
      transitionId,
    } satisfies AcceptedCardTransition;
  }, [
    cardFilter,
    consumePreparedNextTurn,
    currentWord,
    enabledModes,
    limitSpeculation,
    newReviewRatio,
    nextTransitionId,
    recordAcceptedCard,
    operations,
    presentPreparedCandidate,
    queueTurn,
    reviewCounter,
    trainingSessionId,
  ]);

  const preparePlatformProgressAction = useCallback(() => {
    if (!currentWord) return;
    const wordMode = currentWord.mode ?? enabledModes[0] ?? "word-to-definition";
    refreshPreparedNextTurn(getTrainingCardKey(currentWord, wordMode));
  }, [currentWord, enabledModes, refreshPreparedNextTurn]);

  const finishAcceptedCardTransition = useCallback(
    async (
      transition: AcceptedCardTransition,
      options: { statsLabel: string; recoverLoadFailure: boolean },
    ): Promise<
      Extract<
        TrainingCardSwipeCommitOutcome,
        | "accepted-next-presented"
        | "accepted-session-complete"
        | "accepted-next-unavailable"
      >
    > => {
      const isCurrentTransition = () => componentMountedRef.current &&
        transition.recoveryOperation.isCurrent();
      if (!isCurrentTransition()) return "accepted-next-unavailable";
      const reachedSessionLimit =
        sessionPlannedTotal !== null &&
        completedActionCountRef.current >= sessionPlannedTotal;
      const backgroundRefresh = refreshAfterAccepted({
        statsLabel: options.statsLabel,
        sessionComplete: reachedSessionLimit,
      }).catch((cause) => {
        trainingDebug.log("Training counters refresh failed", cause);
      });

      if (reachedSessionLimit) {
        presentWord(null);
        finishTrainingUserTransition(transition.transitionId, "session-complete");
        acceptedTransitionRetryRef.current = null;
        setAcceptedTransitionLoadStalled(false);
        setUsableCandidatesExhausted(true);
        void backgroundRefresh;
        return "accepted-session-complete";
      }

      if (transition.isNextCardOverride) {
        nextCardOverrideActiveKeyRef.current = null;
        setNextCardOverrideNotice(null);
      }

      let prefetched = transition.prefetched;
      if (prefetched?.v2Ready || prefetched?.wordContextReady) {
        revalidatePreparedAfterCommit(prefetched, transition.word.id);
        const context = await prefetched.wordContextReady;
        const warmResult = await prefetched.v2Ready?.catch(() => false) ?? false;
        if (!transition.selectionOperation.isCurrent()) {
          // Scope changes/reset invalidate a detached prefetch just as they
          // invalidate an on-demand selection. The accepted mutation remains
          // settled, but an old candidate must not replace the new session.
          void backgroundRefresh;
          finishTrainingUserTransition(transition.transitionId, "cancelled");
          return "accepted-next-unavailable";
        }
        if (context || isTrainingWarmReady(warmResult)) {
          acceptedTransitionRetryRef.current = null;
          setAcceptedTransitionLoadStalled(false);
          presentPreparedCandidate(prefetched.word, transition.transitionId, context);
          void backgroundRefresh;
          return "accepted-next-presented";
        } else {
          if (!prefetched.wordContextReady) await reportCardLoadFailure(
            prefetched.word,
            trainingWarmFailure(warmResult),
            transition.trainingSessionId,
          );
          if (!isCurrentTransition()) {
            finishTrainingUserTransition(transition.transitionId, "cancelled");
            return "accepted-next-unavailable";
          }
          recordTrainingTransitionTiming({
            transitionId: transition.transitionId,
            stage: "next-card.prefetch",
            durationMs: 0,
            outcome: "fallback",
          });
          prefetched = null;
        }
      }

      if (!prefetched) {
        const retry = {
          queueTurn: transition.nextQueueTurn,
          emptyOutcome: "session-complete" as const,
          excludeCardKeys: [
            ...new Set([
              ...reviewedCardKeysRef.current,
              transition.currentCardKey,
            ]),
          ],
        };
        const loadOutcome = await loadNextWord({
          transitionId: transition.transitionId,
          ...retry,
        }).catch((cause) => {
          if (!options.recoverLoadFailure) throw cause;
          setLoadError(
            cause instanceof Error ? cause.message : "training_load_failed",
          );
          return "error" as const;
        });
        if (!isCurrentTransition()) {
          finishTrainingUserTransition(transition.transitionId, "cancelled");
          return "accepted-next-unavailable";
        }
        const stalled = isTrainingLoadFailure(loadOutcome);
        acceptedTransitionRetryRef.current = stalled ? retry : null;
        setAcceptedTransitionLoadStalled(stalled);
        void backgroundRefresh;
        if (stalled) return "accepted-next-unavailable";
        if (loadOutcome === "session-complete") {
          void refreshAfterAccepted({
            statsLabel: options.statsLabel,
            sessionComplete: true,
          }).catch((cause) => {
            trainingDebug.log("Training counters refresh failed", cause);
          });
          return "accepted-session-complete";
        }
        return loadOutcome === "loaded"
          ? "accepted-next-presented"
          : "accepted-next-unavailable";
      }
      acceptedTransitionRetryRef.current = null;
      setAcceptedTransitionLoadStalled(false);
      void backgroundRefresh;
      return "accepted-next-presented";
    },
    [
      loadNextWord,
      presentPreparedCandidate,
      presentWord,
      reportCardLoadFailure,
      refreshAfterAccepted,
      revalidatePreparedAfterCommit,
      sessionPlannedTotal,
    ],
  );

  const acceptPlatformProgressAction = useCallback(
    async (capability: { actionId: PlatformV2TrainingActionCapability["actionId"] | "exclude-pair" | "exclude-headword" | "set-known-directions" }, transitionId?: string) => {
      if (!currentWord || actionLoadingRef.current) {
        return "accepted-next-unavailable" as const;
      }
      actionLoadingRef.current = true;
      setActionLoading(true);
      try {
        // Exclusion affects both directions: a prefetched reverse card may now
        // be unavailable and must return through the authoritative selector.
        if (capability.actionId === "exclude-pair" || capability.actionId === "exclude-headword" || capability.actionId === "set-known-directions") resetPreparedNextTurn();
        const transition = beginAcceptedCardTransition(transitionId);
        if (!transition) return "accepted-next-unavailable" as const;
        return await finishAcceptedCardTransition(transition, {
          statsLabel: `AFTER ${transition.word.headword} (platform-v2)`,
          recoverLoadFailure: true,
        });
      } finally {
        actionLoadingRef.current = false;
        setActionLoading(false);
      }
    }, [beginAcceptedCardTransition, currentWord, finishAcceptedCardTransition, resetPreparedNextTurn],
  );

  function settleQueuedGrade(
    result: Exclude<TrainingGradeDelivery, { kind: "pending" }>,
    advance: OptimisticAdvance | null,
  ) {
    const { request } = result.grade;
    if (!trainingSessionId || request.actionId === "review-exercise") return;
    const previousKey = `${request.target.entryId}:${request.target.cardTypeId}`;

    if (result.kind === "accepted") {
      // A context grade may already be durable while its successor is still
      // being prepared. Keep the old presentation while that transition owns it.
      if ((wordInContext || limitSpeculation) && !advance && currentWord &&
          (request.actionId === "start-learning" || request.actionId === "review-card") &&
          getTrainingCardKey(currentWord, currentMode) === previousKey) {
        signalOnboarding("practice-accepted");
        setRecoverAfterSelection({ runId: trainingSessionId, previousKeys: [previousKey],
          reload: false, accepted: true, acceptedContextAction: request.actionId,
          transitionId: result.grade.transitionId });
        return;
      }
      if (recordAcceptedCard(previousKey)) signalOnboarding("practice-accepted");
      void refreshAfterAccepted({ statsLabel: "AFTER queued training grade" }).catch(() => undefined);
      if (advance?.operation.isCurrent()) {
        setQueueTurn(advance.queue.queueTurn);
        setReviewCounter(advance.queue.reviewCounter);
        if (Date.parse(advance.expiresAt) > Date.now()) {
          setReservedPresentation(current => current ? { ...current, waitingForPreviousGrade: false } : current);
          return;
        }
        // The reservation no longer represents a displayable member. Reuse
        // accepted-grade recovery, including its retry if selection fails.
      }
    } else {
      setQueuedGradeError(result.code);
      finishTrainingUserTransition(result.grade.transitionId, "error-action");
      if (result.code === "training_session_superseded") {
        setReservedPresentation(null);
        return;
      }
    }

    // A resumed selection may already be in flight. Let it return to its
    // owner before replacing an out-of-date presentation.
    setRecoverAfterSelection(current => ({
      runId: trainingSessionId,
      previousKeys: [...(current?.runId === trainingSessionId ? current.previousKeys : []), previousKey],
      reload: Boolean(advance || (current?.runId === trainingSessionId && current.reload)),
      transitionId: result.kind === "accepted" ? result.grade.transitionId : undefined,
      accepted: result.kind === "accepted",
    }));
  }

  useEffect(() => {
    if (!recoverAfterSelection || loadingWord || !currentWord ||
        recoverAfterSelection.runId !== trainingSessionId) return;
    setRecoverAfterSelection(null);
    if (!recoverAfterSelection.reload &&
        !recoverAfterSelection.previousKeys.includes(getTrainingCardKey(currentWord, currentMode))) return;
    if (recoverAfterSelection.acceptedContextAction) {
      void acceptPlatformProgressAction({ actionId: recoverAfterSelection.acceptedContextAction },
        recoverAfterSelection.transitionId);
      return;
    }
    const recovery = operations.capture("recovery");
    presentWord(null);
    if (recoverAfterSelection.accepted && sessionPlannedTotal !== null &&
        completedActionCountRef.current >= sessionPlannedTotal) {
      setUsableCandidatesExhausted(true);
      if (recoverAfterSelection.transitionId) {
        finishTrainingUserTransition(recoverAfterSelection.transitionId, "session-complete");
      }
      void refreshAfterAccepted({ statsLabel: "AFTER queued training grade", sessionComplete: true }).catch(() => undefined);
      return;
    }
    const retry = {
      queueTurn,
      emptyOutcome: "session-complete" as const,
      excludeCardKeys: [...reviewedCardKeysRef.current],
    };
    void loadNextWord({ ...retry, trainingSessionId, transitionId: recoverAfterSelection.transitionId })
      .catch(() => "error" as const).then(result => {
        if (!componentMountedRef.current || !recovery.isCurrent()) return;
        const stalled = isTrainingLoadFailure(result);
        acceptedTransitionRetryRef.current = stalled ? retry : null;
        setAcceptedTransitionLoadStalled(stalled);
      });
  }, [acceptPlatformProgressAction, currentMode, currentWord, loadNextWord, loadingWord, operations, presentWord, queueTurn,
    recoverAfterSelection, refreshAfterAccepted, sessionPlannedTotal, trainingSessionId]);

  const queueProgressAction = useCallback(async (
    capability: PlatformV2TrainingActionCapability,
    transitionId: string,
  ) => {
    if ((!enableOneAhead && !limitSpeculation) || !trainingSessionId || !currentWord || actionLoadingRef.current) return false;
    const cardKey = getTrainingCardKey(currentWord, currentMode);
    const currentReservation = reservedPresentation?.sessionId === trainingSessionId &&
      reservedPresentation.lookup.entry.entryId === currentWord.id &&
      reservedPresentation.cardTypeId === currentMode ? reservedPresentation : null;
    const reservation = currentReservation && !currentReservation.acknowledged && currentReservation.lookup.entry.sourceVersion
      ? {
          permitId: currentReservation.permit.permitId,
          target: {
            sessionId: trainingSessionId,
            entryId: currentWord.id,
            cardTypeId: currentMode,
            sourceVersion: currentReservation.lookup.entry.sourceVersion,
            stateRevision: capability.target.stateRevision,
          },
        }
      : undefined;

    return queueGrade({
      cardKey,
      canQueueCurrent: Boolean(currentReservation),
      queueWithoutSuccessor: (limitSpeculation || wordInContext) && currentDisplayAcknowledged,
      reservation,
      createGrade: () => ({
        request: buildPlatformV2TrainingActionRequest(capability, crypto.randomUUID(), trainingSessionId),
        transitionId,
      }),
      prepareSuccessor: () => {
        if (limitSpeculation || nextCardOverrideActiveKeyRef.current === cardKey ||
            sessionPlannedTotal !== null && completedActionCountRef.current + 1 >= sessionPlannedTotal) return null;
        const candidate = peekReservation(cardKey);
        if (!candidate || wordInContext && !candidate.reserved.wordContext) return null;
        const operation = operations.capture("recovery");
        return {
          advance: {
            operation,
            expiresAt: candidate.reserved.permit.expiresAt,
            queue: getNextQueueTransition({ cardFilter, queueTurn, reviewCounter, newReviewRatio }),
          },
          isCurrent: () => componentMountedRef.current && operation.isCurrent() &&
            (!wordInContext || peekReservation(cardKey)?.reserved.permit.permitId === candidate.reserved.permit.permitId),
          present: () => {
            consumePreparedNextTurn(cardKey);
            setQueuedGradeError(null);
            presentWord(candidate.word, transitionId, { ...candidate.reserved, waitingForPreviousGrade: true, retryDelivery });
          },
        };
      },
    });
  }, [cardFilter, consumePreparedNextTurn, currentDisplayAcknowledged, currentMode, currentWord, enableOneAhead, limitSpeculation, newReviewRatio,
    operations, peekReservation, presentWord, queueGrade, queueTurn, reservedPresentation, reviewCounter, retryDelivery,
    sessionPlannedTotal, trainingSessionId, wordInContext]);

  const markReservedPresentationAcknowledged = useCallback((permitId: string) => {
    setReservedPresentation(current => current?.permit.permitId === permitId && !current.acknowledged
      ? { ...current, acknowledged: true } : current);
  }, []);

  const retryAcceptedTransitionLoad = useCallback(async () => {
    const retry = acceptedTransitionRetryRef.current;
    if (!retry || actionLoadingRef.current) return "skipped" as const;
    actionLoadingRef.current = true;
    setActionLoading(true);
    try {
      const transitionId = createTrainingTransitionId();
      beginTrainingUserTransition(transitionId, "retry");
      const outcome = await loadNextWord({ transitionId, ...retry }).catch(
        (cause) => {
          setLoadError(
            cause instanceof Error ? cause.message : "training_load_failed",
          );
          return "error" as const;
        },
      );
      const stalled = isTrainingLoadFailure(outcome);
      if (!stalled) acceptedTransitionRetryRef.current = null;
      setAcceptedTransitionLoadStalled(stalled);
      return outcome;
    } finally {
      actionLoadingRef.current = false;
      setActionLoading(false);
    }
  }, [loadNextWord]);

  const queuedGradePending = Boolean((enableOneAhead || limitSpeculation) && trainingSessionId && currentWord &&
    hasPendingTrainingGrade(userId, trainingSessionId, currentWord.id, currentMode));

  return {
    currentMode,
    loadingWord,
    actionLoading,
    loadError,
    acceptedTransitionLoadStalled,
    usableCandidatesExhausted,
    reportLoadError: setLoadError,
    reportCardLoadFailure,
    retryCardLoadFailure,
    retryAcceptedTransitionLoad,
    nextTransitionId,
    currentPresentationId,
    nextCardOverrideNotice,
    loadNextWord,
    beginSessionScopeChange,
    replaceSessionScopeAndLoad,
    requestNextCardOverride,
    resetFocusQueue,
    resetQueueForFilter,
    clearReviewedSession,
    preparePlatformProgressAction,
    acceptPlatformProgressAction,
    queueProgressAction,
    acknowledgeReservedPresentation: markReservedPresentationAcknowledged,
    reservedPresentation: reservedPresentation && reservedPresentation.sessionId === trainingSessionId &&
      reservedPresentation.lookup.entry.entryId === currentWord?.id &&
      reservedPresentation.cardTypeId === currentMode ? reservedPresentation : null,
    preparedWordContext,
    queuedGradeError,
    recoveringQueuedGrade: queuedGradePending || Boolean(wordInContext &&
      (actionLoading || recoverAfterSelection?.acceptedContextAction)),
    retryPendingContextGrade: wordInContext && queuedGradePending ? retryDelivery : undefined,
  };
}
