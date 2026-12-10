"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ensurePlatformV2TrainingEntryValidThroughProgressAction,
  prefetchPlatformV2TrainingEntry,
  peekPrefetchedPlatformV2TrainingEntry,
  type PlatformV2TrainingEntryResult,
  type PlatformV2TrainingLookupResult,
} from "@/lib/platform/platformV2TrainingClient";
import { reserveNextTrainingCard, type CurrentTrainingCardPermit } from "@/lib/platform/trainingCurrentCardClient";
import { withPlatformRequestTimeout } from "@/lib/platform/platformFetchWithTimeout";
import { loadWordContextPrompt, type WordContextLoadResult } from "@/lib/training/wordContextPrompt";
import { resolveSentenceExerciseContent, resolveSentencePrompt } from "@/lib/training/sentenceExerciseContent";
import { onDictionaryTranslationReady } from "@/lib/translation/dictionaryTranslationEvents";
import { preloadPlatformV2Audio } from "@/lib/platform/platformV2TrainingMediaClient";
import { preparePlatformV2TrainingEntry } from "@/lib/platform/platformV2TrainingPreparationClient";
import {
  createTrainingTransitionId,
  measureTrainingTransitionStage,
  recordTrainingTransitionTiming,
} from "@/lib/training/trainingTransitionTiming";
import { predictNextQueueTurn } from "@/lib/training/trainingQueue";
import { evaluateTrainingCardRenderability } from "@/lib/training/trainingCardRenderability";
import type {
  CardFilter,
  QueueTurn,
  TrainingMode,
  TrainingWord,
} from "@/lib/types";
import type { TrainingSessionUnavailableReason } from "@/lib/training/selectionService";

export type TrainingWarmResult =
  | boolean
  | { ready: false; unavailableReason: TrainingSessionUnavailableReason };

export type PreparedWordContextTrainingCard = {
  userId: string;
  sessionId: string;
  contentLanguageCode: string;
  translationTargetLanguageCode: string;
  lookup: PlatformV2TrainingEntryResult;
  context: Extract<WordContextLoadResult, { state: "ready" }>;
};

export type ReservedTrainingCard = {
  userId: string;
  sessionId: string;
  cardTypeId: TrainingMode;
  lookup: PlatformV2TrainingEntryResult;
  permit: CurrentTrainingCardPermit;
  wordContext?: PreparedWordContextTrainingCard;
};

export type PreparedNextTrainingTurn = {
  forWordId: string;
  contextScope?: string;
  forCardKey: string;
  queueTurn: QueueTurn;
  word: TrainingWord;
  v2Ready: Promise<TrainingWarmResult> | null;
  transitionId: string;
  reserved?: ReservedTrainingCard;
  wordContextReady?: Promise<PreparedWordContextTrainingCard | null>;
};

type Inputs = {
  cacheOwnerId: string;
  currentWord: TrainingWord | null;
  reserveSessionId?: string;
  wordInContext?: boolean;
  paused?: boolean;
  currentMode: TrainingMode;
  enabledModes: TrainingMode[];
  contentLanguageCode: string;
  translationTargetLanguageCode: string | null;
  queueTurn: QueueTurn;
  cardFilter: CardFilter;
  reviewCounter: number;
  newReviewRatio: number;
  selectNext: (
    predictedQueueTurn: QueueTurn,
    currentCardKey: string,
  ) => Promise<TrainingWord | null>;
};

export function usePreparedNextTrainingTurn(input: Inputs) {
  const {
    cacheOwnerId,
    currentWord,
    reserveSessionId,
    wordInContext,
    paused,
    currentMode,
    enabledModes,
    contentLanguageCode,
    translationTargetLanguageCode,
    queueTurn,
    cardFilter,
    reviewCounter,
    newReviewRatio,
    selectNext,
  } = input;
  const contextScope = wordInContext ? JSON.stringify([
    cacheOwnerId, reserveSessionId, contentLanguageCode, translationTargetLanguageCode,
  ]) : undefined;
  const currentContextScope = useRef(contextScope);
  useLayoutEffect(() => { currentContextScope.current = contextScope; }, [contextScope]);
  const tokenRef = useRef(0);
  const [nextTransitionId, setNextTransitionId] = useState<string | null>(null);
  const candidateRef = useRef<PreparedNextTrainingTurn | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const consumedContextController = useRef<AbortController | null>(null);
  const activeTransitionIdRef = useRef<string | null>(null);
  const ownedForCardKeyRef = useRef<string | null>(null);
  const warmWord = useCallback(
    async (
      word: TrainingWord,
      signal?: AbortSignal,
      transitionId = createTrainingTransitionId(),
    ) => {
      const mode = word.mode ?? enabledModes[0] ?? "word-to-definition";
      if (!isPlatformV2TrainingMode(mode)) return true;
      try {
        const preparation = {
          cacheOwnerId,
          entryId: word.id,
          cardTypeId: mode,
          contentLanguageCode,
          translationTargetLanguageCode,
          transitionId,
          generateMissingTranslation: true,
          signal,
        };
        const lookupRequest = prefetchPlatformV2TrainingEntry(preparation);
        void preparePlatformV2TrainingEntry(preparation).catch(() => undefined);
        const lookup = await lookupRequest;
        if (signal?.aborted) return false;
        if (lookup.state === "ready") {
          const renderability = evaluateTrainingCardRenderability(lookup.entry, mode);
          return renderability.renderable
            ? true
            : { ready: false, unavailableReason: renderability.reason } as const;
        }
        if (lookup.state === "entry-not-found") {
          return {
            ready: false,
            unavailableReason: "entry-not-found",
          } as const;
        }
        if (lookup.state === "projection-missing") {
          return {
            ready: false,
            unavailableReason: "projection-missing",
          } as const;
        }
        return false;
      } catch {
        return false;
      }
    },
    [
      cacheOwnerId,
      contentLanguageCode,
      enabledModes,
      translationTargetLanguageCode,
    ],
  );

  const cancelCurrent = useCallback(() => {
    tokenRef.current += 1;
    if (controllerRef.current && activeTransitionIdRef.current) {
      recordTrainingTransitionTiming({
        transitionId: activeTransitionIdRef.current,
        stage: "next-card.preparation",
        durationMs: 0,
        outcome: "cancelled",
      });
    }
    controllerRef.current?.abort();
    controllerRef.current = null;
    activeTransitionIdRef.current = null;
    candidateRef.current = null;
    setNextTransitionId(null);
  }, []);

  const reset = useCallback(() => {
    ownedForCardKeyRef.current = null;
    consumedContextController.current?.abort();
    consumedContextController.current = null;
    cancelCurrent();
  }, [cancelCurrent]);

  const consumeForCard = useCallback(
    (cardKey: string) => {
      const candidate = candidateRef.current;
      if (!candidate || candidate.forCardKey !== cardKey || candidate.contextScope !== contextScope) {
        // Acceptance closes preparation for the card being left even when its
        // candidate has not materialized. The on-demand fallback is now the sole
        // owner of next-card selection, so abort and invalidate the old chain.
        cancelCurrent();
        ownedForCardKeyRef.current = cardKey;
        return null;
      }
      candidateRef.current = null;
      // The accepted transition now owns this in-flight preparation. Detach its
      // controller so the next queue-turn effect cannot abort work that the
      // current transition is explicitly waiting for.
      if (candidate.wordContextReady) consumedContextController.current = controllerRef.current;
      controllerRef.current = null;
      activeTransitionIdRef.current = null;
      ownedForCardKeyRef.current = cardKey;
      return candidate;
    },
    [cancelCurrent, contextScope],
  );

  const peekReservation = useCallback((cardKey: string) => {
    const candidate = candidateRef.current;
    if (candidate?.forCardKey !== cardKey || candidate.contextScope !== currentContextScope.current || !candidate.reserved ||
        Date.parse(candidate.reserved.permit.expiresAt) <= Date.now()) return null;
    return { word: candidate.word, reserved: candidate.reserved, transitionId: candidate.transitionId };
  }, []);

  const refreshForCard = useCallback(
    (cardKey: string) => {
      const candidate = candidateRef.current;
      if (
        !candidate ||
        candidate.forCardKey !== cardKey ||
        !candidate.v2Ready || candidate.wordContextReady
      ) {
        return null;
      }
      recordTrainingTransitionTiming({
        transitionId: candidate.transitionId,
        stage: "next-card.prefetch",
        durationMs: 0,
        outcome: "proactive-refresh",
      });
      const mode =
        candidate.word.mode ?? enabledModes[0] ?? "word-to-definition";
      const refreshed = ensurePlatformV2TrainingEntryValidThroughProgressAction(
        {
          cacheOwnerId,
          entryId: candidate.word.id,
          cardTypeId: mode,
          contentLanguageCode,
          translationTargetLanguageCode,
          transitionId: candidate.transitionId,
          signal: controllerRef.current?.signal,
        },
      ).then((lookup) => {
        const warmResult = trainingWarmResultFor(lookup, mode);
        recordTrainingTransitionTiming({
          transitionId: candidate.transitionId,
          stage: "next-card.prefetch",
          durationMs: 0,
          outcome: warmResult === true
            ? "proactive-refresh-ready"
            : "proactive-refresh-failed",
        });
        return warmResult;
      }, () => false as const);
      candidate.v2Ready = refreshed;
      return refreshed;
    },
    [
      cacheOwnerId,
      contentLanguageCode,
      enabledModes,
      translationTargetLanguageCode,
    ],
  );

  // Learn/Known on one direction also changes the sibling direction of the same
  // meaning, so its preparation must be re-read after the action has committed.
  const revalidateAfterCommit = useCallback(
    (candidate: PreparedNextTrainingTurn, acceptedEntryId: string) => {
      if (!candidate.v2Ready || candidate.word.id !== acceptedEntryId) {
        return candidate.v2Ready;
      }
      const mode =
        candidate.word.mode ?? enabledModes[0] ?? "word-to-definition";
      recordTrainingTransitionTiming({
        transitionId: candidate.transitionId,
        stage: "next-card.prefetch",
        durationMs: 0,
        outcome: "same-meaning-revalidate",
      });
      const revalidated = prefetchPlatformV2TrainingEntry({
        cacheOwnerId,
        entryId: candidate.word.id,
        cardTypeId: mode,
        contentLanguageCode,
        translationTargetLanguageCode,
        transitionId: candidate.transitionId,
        bypassCache: true,
      }).then(
        (lookup) => trainingWarmResultFor(lookup, mode),
        () => false as const,
      );
      candidate.v2Ready = revalidated;
      return revalidated;
    },
    [
      cacheOwnerId,
      contentLanguageCode,
      enabledModes,
      translationTargetLanguageCode,
    ],
  );

  useEffect(() => {
    if (!currentWord?.id || paused) return;
    const forWordId = currentWord.id;
    const forCardKey = `${forWordId}:${currentWord.mode ?? currentMode}`;
    if (ownedForCardKeyRef.current === forCardKey) return;
    ownedForCardKeyRef.current = null;
    cancelCurrent();
    const predictedQueueTurn = predictNextQueueTurn({
      cardFilter,
      queueTurn,
      reviewCounter,
      newReviewRatio,
    });
    const transitionId = createTrainingTransitionId();
    setNextTransitionId(transitionId);
    const token = tokenRef.current;
    const controller = new AbortController();
    let renewal: ReturnType<typeof setTimeout> | undefined;
    let renewOnReturn: (() => void) | undefined;
    let detachTranslation: (() => void) | undefined;
    controllerRef.current = controller;
    activeTransitionIdRef.current = transitionId;

    void measureTrainingTransitionStage(
      transitionId,
      "next-card.selection",
      () => selectNext(predictedQueueTurn, forCardKey),
      (selected) => (selected ? "ready" : "empty"),
    )
      .then(async (word) => {
        if (!word || controller.signal.aborted || tokenRef.current !== token)
          return;
        const mode = word.mode ?? enabledModes[0] ?? "word-to-definition";
        const contextual = wordInContext && reserveSessionId && translationTargetLanguageCode && mode === "definition-to-word";
        const prepareContext = contextual ? (readOnly: boolean) =>
          prepareWordContextCard({
            userId: cacheOwnerId, sessionId: reserveSessionId, entryId: word.id,
            contentLanguageCode, translationTargetLanguageCode, transitionId,
            signal: controller.signal, readOnly,
          }) : null;
        const wordContextReady = prepareContext?.(false);
        const v2Ready = !wordContextReady && isPlatformV2TrainingMode(mode)
          ? warmWord(word, controller.signal, transitionId)
          : null;
        const candidate: PreparedNextTrainingTurn = {
          forWordId,
          contextScope,
          forCardKey,
          queueTurn: predictedQueueTurn,
          word,
          v2Ready,
          transitionId,
          wordContextReady,
        };
        candidateRef.current = candidate;
        // A grade can change eligibility/state for the other direction of the same meaning.
        if (!reserveSessionId || forWordId === word.id || !isPlatformV2TrainingMode(mode) ||
            (!wordContextReady && (!v2Ready || (await v2Ready) !== true))) return;
        const lookupInput = {
          cacheOwnerId, entryId: word.id, cardTypeId: mode,
          contentLanguageCode, translationTargetLanguageCode,
          signal: controller.signal, transitionId,
        };
        let requestingReservation = false;
        const reserve = async (revalidate: boolean) => {
          if (controller.signal.aborted || candidateRef.current !== candidate || requestingReservation) return;
          requestingReservation = true;
          try {
            if (revalidate && prepareContext) candidate.wordContextReady = prepareContext(true);
            const contextCard = await candidate.wordContextReady;
            const lookup = prepareContext ? contextCard?.lookup : revalidate
              ? await prefetchPlatformV2TrainingEntry({ ...lookupInput, bypassCache: true })
              : peekPrefetchedPlatformV2TrainingEntry(lookupInput);
            if (lookup?.state !== "ready" || !lookup.entry.sourceVersion ||
                !evaluateTrainingCardRenderability(lookup.entry, mode).renderable ||
                candidateRef.current !== candidate) return;
            const permit = await reserveNextTrainingCard(cacheOwnerId, {
              sessionId: reserveSessionId,
              entryId: word.id,
              cardTypeId: mode,
              sourceVersion: lookup.entry.sourceVersion,
              stateRevision: lookup.entry.card?.stateRevision ?? "untracked",
            }, controller.signal);
            if (controller.signal.aborted || candidateRef.current !== candidate) return;
            candidate.reserved = { userId: cacheOwnerId, sessionId: reserveSessionId, cardTypeId: mode, lookup, permit,
              ...(contextCard ? { wordContext: contextCard } : {}) };
            clearTimeout(renewal);
            const renewIn = Date.parse(permit.expiresAt) - Date.now() - 20_000;
            if (renewIn > 0) renewal = setTimeout(() => renewOnReturn?.(), renewIn);
          } finally {
            requestingReservation = false;
          }
        };
        renewOnReturn = () => {
          const expiresAt = candidate.reserved?.permit.expiresAt;
          if (document.visibilityState === "hidden" ||
              (expiresAt && Date.parse(expiresAt) - Date.now() > 20_000)) return;
          void reserve(true).catch(() => undefined);
        };
        document.addEventListener("visibilitychange", renewOnReturn);
        window.addEventListener("online", renewOnReturn);
        const initialReservation = reserve(false);
        if (contextual) detachTranslation = onDictionaryTranslationReady(event => {
          if (event.entryId !== word.id || event.targetLanguageCode !== translationTargetLanguageCode || candidate.reserved) return;
          renewOnReturn?.();
        }, { entryId: word.id, targetLanguageCode: translationTargetLanguageCode });
        await initialReservation;
      })
      .catch(() => undefined);

    return () => {
      clearTimeout(renewal);
      detachTranslation?.();
      if (renewOnReturn) {
        document.removeEventListener("visibilitychange", renewOnReturn);
        window.removeEventListener("online", renewOnReturn);
      }
      cancelCurrent();
    };
  }, [
    cacheOwnerId,
    contentLanguageCode,
    contextScope,
    paused,
    reserveSessionId,
    translationTargetLanguageCode,
    cardFilter,
    currentMode,
    currentWord,
    enabledModes,
    newReviewRatio,
    queueTurn,
    reviewCounter,
    selectNext,
    cancelCurrent,
    warmWord,
    wordInContext,
  ]);

  useEffect(() => () => {
    consumedContextController.current?.abort();
    consumedContextController.current = null;
  }, [cacheOwnerId, reserveSessionId, contentLanguageCode, translationTargetLanguageCode]);

  return {
    warmWord,
    refreshForCard,
    revalidateAfterCommit,
    consumeForCard,
    peekReservation,
    reset,
    nextTransitionId,
  };
}

async function prepareWordContextCard(input: {
  userId: string;
  sessionId: string;
  entryId: string;
  contentLanguageCode: string;
  translationTargetLanguageCode: string;
  transitionId: string;
  signal: AbortSignal;
  readOnly: boolean;
}): Promise<PreparedWordContextTrainingCard | null> {
  const { userId, sessionId, entryId, contentLanguageCode, translationTargetLanguageCode, transitionId } = input;
  try {
    return await withPlatformRequestTimeout(async signal => {
      const loadContext = (readOnly: boolean) => loadWordContextPrompt({
        userId, sessionId, entryId, contentLanguageCode, translationTargetLanguageCode, signal, background: true, readOnly,
      });
      let context = await loadContext(input.readOnly);
      if (!input.readOnly) {
        while (context.state === "translation-pending" && !signal.aborted) {
          await waitForBackgroundTranslation(signal);
          if (!signal.aborted) context = await loadContext(true);
        }
      }
      if (context.state !== "ready" || signal.aborted) return null;
      const lookup = await prefetchPlatformV2TrainingEntry({
        cacheOwnerId: userId, entryId, cardTypeId: "definition-to-word", contentLanguageCode,
        translationTargetLanguageCode, transitionId, signal, bypassCache: true,
      });
      if (lookup.state !== "ready" || signal.aborted ||
          (lookup.entry.card && lookup.entry.card.cardTypeId !== "definition-to-word") ||
          !evaluateTrainingCardRenderability(lookup.entry, "definition-to-word").renderable) return null;
      const content = resolveSentenceExerciseContent({ entryId, ...context.prompt }, lookup.group);
      if (!content || resolveSentencePrompt(content, translationTargetLanguageCode).status !== "ready") return null;
      const audio = lookup.group.header.audio;
      if (audio) void preloadPlatformV2Audio({
        cacheOwnerId: userId, capability: audio, entryId, sourceVersion: lookup.entry.sourceVersion,
        text: lookup.group.header.text, transitionId, signal: input.signal,
      }).catch(() => undefined);
      return { userId, sessionId, contentLanguageCode, translationTargetLanguageCode, lookup, context };
    }, input.signal);
  } catch {
    return null;
  }
}

function waitForBackgroundTranslation(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 2000);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function trainingWarmResultFor(
  lookup: PlatformV2TrainingLookupResult,
  mode: TrainingMode,
): TrainingWarmResult {
  if (lookup.state === "ready") {
    const renderability = evaluateTrainingCardRenderability(lookup.entry, mode);
    return renderability.renderable
      ? true
      : { ready: false, unavailableReason: renderability.reason };
  }
  if (lookup.state === "entry-not-found") {
    return { ready: false, unavailableReason: "entry-not-found" };
  }
  if (lookup.state === "projection-missing") {
    return { ready: false, unavailableReason: "projection-missing" };
  }
  return false;
}

function isPlatformV2TrainingMode(
  mode: TrainingMode,
): mode is "word-to-definition" | "definition-to-word" | "listen-recognize" {
  return (
    mode === "word-to-definition" ||
    mode === "definition-to-word" ||
    mode === "listen-recognize"
  );
}
