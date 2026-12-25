import { dailyExerciseLimitReached, publishExerciseAllowanceChange } from "@/lib/training/dailyExerciseAllowance";
import type { EmptyTrainingPlan } from "@/lib/training/emptyTrainingPlan";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { selectionDraft } from "@/lib/training/setups/selectionDraft";

import { localizedField } from "@/lib/i18n/catalog";
import { sourceWordSelection } from "@/lib/training/sourceWordSelection";
import {libraryTrainingCriteria} from "@/lib/vocabulary/selection";
import { useTrainingOperationScope } from "../useTrainingOperationScope";
import type { TrainingOperation } from "@/lib/training/trainingOperationScope";
import { isTrainingSetupPaused } from "@/lib/training/setups/availability";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  fetchTrainingScenarios,
  readTrainingStartGeneration,
  startTrainingSession,
  updateActiveTrainingScope,
} from "@/lib/trainingService";
import type { TrainingSession, TrainingSessionPlanScope } from "@/lib/trainingService";
import type {
  CardFilter,
  DetailedStats,
  TrainingExerciseFamily,
  TrainingFocusFilter,
  TrainingMode,
  TrainingScenario,
  TrainingSessionSize,
  TrainingSessionPlan,
  WordListSummary,
  WordListType,
} from "@/lib/types";
import type {
  PlatformIdiomExerciseSessionV2,
  PlatformTranslationExerciseSessionV2,
} from "../../../../../packages/shared/types/platformV2";
import type { StartPlatformV2IdiomTrainingSessionInput } from "@/lib/platform/platformV2IdiomExerciseClient";
import type { startPlatformV2TranslationTrainingSession } from "@/lib/platform/platformV2TranslationExerciseClient";
import { platformV2IdiomExercisesEnabled, platformV2TranslationExercisesEnabled } from "@/lib/platform/platformV2Rollout";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type {
  TrainingPilotStatus,
  TrainingSetupDraft,
  TrainingSetupOption,
} from "./TrainingTodaySetup";
import { isTrainingSetupDraftSupported, isTrainingSetupMaterialAvailable } from "./TrainingTodaySetup";
import {
  beginTrainingUserTransition,
  createTrainingTransitionId,
  finishTrainingUserTransition,
  measureTrainingTransitionStage,
} from "@/lib/training/trainingTransitionTiming";
import { deriveTrainingPilotSetupStatus } from "@/lib/training/trainingReadiness";
import { withTrainingGradeStartBarrier } from "@/lib/training/trainingGradeOutbox";
import { forwardAbortSignal, withPlatformRequestTimeout } from "@/lib/platform/platformFetchWithTimeout";
import {
  isTrainingLoadFailure,
  type LoadNextTrainingTurnResult,
} from "@/lib/training/trainingSelectionOutcome";

export type TrainingStartOptions = {
  trainingId?: string;
  reviewTiming?: "early";
  resumeTopicFromSessionId?: string;
};

type TrainingScope = {
  listId: string | null;
  listType: WordListType | null;
};

export type TrainingSessionStartContext = {
  resumeTopicFromSessionId?: string;
  trainingId?: string;
  sessionName?: string;
  languageCode: string;
  scope: TrainingScope;
  draft: TrainingSetupDraft;
  focusFilter: TrainingFocusFilter;
};

export type TrainingPilotSession = TrainingSession | PlatformIdiomExerciseSessionV2 | PlatformTranslationExerciseSessionV2;

type CommitPilotDraftParams = {
  initialWordModes?: string[];
  ensureFreshCatalogForStart?: () => Promise<boolean>;
  dailyLimitReached?: boolean;
  userId?: string;
  languageCode: string;
  resolveList: (value: string) => WordListSummary | null;
  applyListLocally: (list: WordListSummary) => void;
  applyPreferences: (draft: TrainingSetupDraft) => void;
  applyFocusFilter: (filter: TrainingFocusFilter) => void;
  resetQueue: () => void;
  loadStats: (scope: TrainingScope) => void;
  loadWord: (request: {
    scope: TrainingScope;
    queueTurn: "new";
    scenario: string;
    cardFilter: CardFilter;
    focusFilter: TrainingFocusFilter;
    trainingSessionId?: string;
    transitionId?: string;
  }) => Promise<LoadNextTrainingTurnResult>;
  startIdiomSession?: (
    input: StartPlatformV2IdiomTrainingSessionInput,
  ) => Promise<PlatformIdiomExerciseSessionV2 | EmptyTrainingPlan>;
  startTranslationSession?: typeof startPlatformV2TranslationTrainingSession;
  reportError: (error: string | null) => void;
  reportCardError?: (error: string) => void;
  onPlanReady?: (plan: TrainingSessionPlan) => void;
  onStarting?:()=>void;
  onEmptyPlan?: (draft:TrainingSetupDraft,options?:TrainingStartOptions)=>void;
  onSessionReady?: (
    session: TrainingPilotSession,
    context: TrainingSessionStartContext,
  ) => void;
};

type PilotControllerParams = {
  enabled: boolean;
  presentationActive?: boolean;
  translationTargetLanguageCode?: string | null;
  interfaceLanguage: OnboardingLanguage;
  setupPrerequisites: "pending" | "ready" | "error";
  activeScenario: string;
  enabledModes: TrainingMode[];
  cardFilter: CardFilter;
  activeListValue: string;
  newReviewRatio: number;
  sessionSize: TrainingSessionSize;
  focusFilter: TrainingFocusFilter;
  listOptions: TrainingSetupOption[];
  dictionaryOptions: TrainingSetupOption[];
  sourceOptions: TrainingSetupOption[];
  onCommitDraft: (draft: TrainingSetupDraft, sessionName?: string, options?:TrainingStartOptions, transitionId?: string, operation?:TrainingOperation) => Promise<boolean>;
  onRetry: () => Promise<unknown> | void;
  initialTransitionId?: string;
  loadTrainingScenarios?: () => Promise<TrainingScenario[]>;
};

const isTrainingMode = (value: string): value is TrainingMode =>
  value === "word-to-definition" ||
  value === "definition-to-word" ||
  value === "listen-recognize";

export function useCommitTrainingPilotDraft({
  initialWordModes,
  userId,
  languageCode,
  resolveList,
  ensureFreshCatalogForStart,
  dailyLimitReached,
  applyListLocally,
  applyPreferences,
  applyFocusFilter,
  resetQueue,
  loadStats,
  loadWord,
  startIdiomSession,
  startTranslationSession,
  reportError,
  reportCardError,
  onPlanReady,
  onSessionReady,
  onEmptyPlan,
  onStarting,
}: CommitPilotDraftParams) {
  const operations=useTrainingOperationScope(JSON.stringify([userId,languageCode]));
  const startRequestRef = useRef<{
    key: string;
    requestId: string;
    expectedRunGeneration: number;
  } | null>(
    null,
  );
  return useCallback(
    async (draft: TrainingSetupDraft, sessionName?: string, options?:TrainingStartOptions, diagnosticTransitionId?: string, parentOperation?:TrainingOperation) => {
      const localOperation=operations.begin("start");
      const operation=parentOperation ? {signal:localOperation.signal,isCurrent:()=>localOperation.isCurrent()&&parentOperation.isCurrent()} : localOperation;
      if (!userId) return false;
      const transitionId = draft.family === "idiom" || draft.family === "sentence"
        ? undefined : diagnosticTransitionId;
      const finishStart = (outcome: string) => {
        if (transitionId) finishTrainingUserTransition(transitionId, outcome);
      };
      if (dailyLimitReached) {
        finishStart("daily-exercise-limit");
        return false;
      }
      if (isTrainingSetupPaused(draft)) {
        reportError("training_sentences_unavailable");
        return false;
      }
      if (ensureFreshCatalogForStart) {
        const fresh = await ensureFreshCatalogForStart();
        if (!operation.isCurrent()) return false;
        if (!fresh) {
          finishStart("scope-unconfirmed");
          reportError("training_catalog_unconfirmed");
          return false;
        }
      }
      const collectionMode = !draft.materialMode || draft.materialMode === "collection";
      const selectedList = collectionMode ? resolveList(draft.listValue) : null;
      if (collectionMode && !selectedList) {
        reportError("training_material_unavailable");
        return false;
      }
      if (draft.materialMode === "selected-dictionaries" && !draft.dictionaryIds?.length) {
        reportError("training_material_unavailable");
        return false;
      }
      const scope: TrainingScope = selectedList
        ? { listId: selectedList.id, listType: selectedList.type }
        : { listId: null, listType: null };
      const dictionaryScope: TrainingFocusFilter["dictionaryScope"] =
        draft.materialMode === "all-dictionaries"
          ? { mode: "all", languageCode }
          : draft.materialMode === "selected-dictionaries"
            ? { mode: "selected", languageCode, dictionaryIds: draft.dictionaryIds ?? [] }
            : undefined;
      const focusFilter: TrainingFocusFilter = {
        ...(options?.reviewTiming ? {reviewTiming:options.reviewTiming} : {}),
        dateWindow: draft.dateWindow,
        ...(draft.dateWindow === "daysAgo"
          ? { daysAgo: draft.daysAgo ?? 7 }
          : {}),
        ...(draft.sourceValue.startsWith("source:")
          ? { sourceId: draft.sourceValue.slice("source:".length) }
          : draft.sourceValue === "kind:youtube"
            ? { sourceKind: "youtube" }
            : {}),
        ...sourceWordSelection(draft),
        ...(draft.vocabulary?{vocabulary:draft.vocabulary}:{}),
        ...(draft.librarySelection?{librarySelection:libraryTrainingCriteria(draft.librarySelection)}:{}),
        ...(draft.partOfSpeech?.length
          ? { partOfSpeech: [...new Set(draft.partOfSpeech)].sort() }
          : {}),
        ...(draft.nounArticles?.length
          ? { nounArticles: [...new Set(draft.nounArticles)].sort() }
          : {}),
        ...(dictionaryScope ? { dictionaryScope } : {}),
      };

      const ordinary=draft.family!=="idiom"&&draft.family!=="sentence";
      if(draft.family==="idiom"&&!startIdiomSession){reportError("training_idiom_unavailable");return false;}
      if(draft.family==="sentence"&&!startTranslationSession){reportError("training_sentences_unavailable");return false;}
      const replacement = await withTrainingGradeStartBarrier(userId, operation.isCurrent, async lockHeld => {
        onStarting?.();
        const runRequest = async <T>(send: (signal?: AbortSignal) => Promise<T>, abortOnExit: boolean) => {
          if (!lockHeld) return send();
          // A dispatched Start may already have changed the active run. Keep
          // the lock through its bounded attempt even if its view closes.
          if (!abortOnExit) return withPlatformRequestTimeout(send);
          const cancellation = new AbortController();
          const detachStart = forwardAbortSignal(operation.signal, cancellation);
          const detachParent = forwardAbortSignal(parentOperation?.signal, cancellation);
          try {
            return await withPlatformRequestTimeout(send, cancellation.signal);
          } finally {
            detachParent();
            detachStart();
          }
        };
        const saveScope = (signal?: AbortSignal) => updateActiveTrainingScope({
          userId,
          languageCode,
          listId: scope.listId,
          listType: scope.listType,
          // Idiom exercises own a separate server queue. Keep the persisted
          // ordinary scope valid while the draft carries the family boundary.
          activeScenario: draft.family === "meaning" ? draft.scenarioId : "understanding",
          cardFilter: draft.cardFilter,
          // A first scope inherits word preferences. Null keeps an existing
          // scope unchanged when translation forces reverse recall.
          modesEnabled: draft.family === "word-in-context" ? initialWordModes ?? null : draft.modes,
          newReviewRatio: draft.newReviewRatio,
          ...(signal ? { signal } : {}),
        });
        const commitScope = () => runRequest(saveScope, true);
        let result: Awaited<ReturnType<typeof updateActiveTrainingScope>>;
        try {
          result = transitionId
            ? await measureTrainingTransitionStage(
                transitionId, "training.scope-commit", commitScope,
                (response) => response.error ? "error" : "ready",
              )
            : await commitScope();
        } catch (error) {
          if(!operation.isCurrent())return undefined;
          finishStart("scope-error");
          if (error instanceof Error && error.message === "platform_request_timeout") {
            reportError("training_scope_update_failed");
            return undefined;
          }
          throw error;
        }
        if(!operation.isCurrent())return undefined;
        if (result.error) {
          reportError("training_scope_update_failed");
          finishStart("scope-error");
          return undefined;
        }

        const startKey = JSON.stringify({
          userId,
          languageCode,
          scope,
          family: draft.family ?? "meaning",
          modes: draft.modes,
          cardFilter: draft.cardFilter,
          newReviewRatio: draft.newReviewRatio,
          focusFilter,
          sessionSize: draft.sessionSize,
        });
        try {
          if (startRequestRef.current?.key !== startKey) {
            const expectedRunGeneration = await runRequest(
              signal => readTrainingStartGeneration(userId, signal), true,
            );
            if (!operation.isCurrent()) return undefined;
            startRequestRef.current = {
              key: startKey,
              requestId: crypto.randomUUID(),
              expectedRunGeneration,
            };
          }
          const { requestId, expectedRunGeneration } = startRequestRef.current;
          const sendStart = (signal?: AbortSignal): Promise<TrainingPilotSession | EmptyTrainingPlan | null> => {
            const exerciseScope: Omit<StartPlatformV2IdiomTrainingSessionInput, "direction" | "sessionSize"> = {
              userId, requestId, expectedRunGeneration, listId: scope.listId, listType: scope.listType ?? "curated",
              cardFilter: draft.cardFilter, trainingFilter: focusFilter, newReviewRatio: draft.newReviewRatio,
              ...(signal ? { signal } : {}),
            };
            if (draft.family === "idiom") return startIdiomSession!({
              ...exerciseScope,
              direction: draft.modes.includes("definition-to-word") ? draft.modes.includes("word-to-definition") ? "mixed" : "reverse" : "direct",
              sessionSize: typeof draft.sessionSize === "number" ? draft.sessionSize
                : options?.reviewTiming === "early" && draft.sessionSize === "all-due-today" ? "all-due-today" : defaultSessionLength,
            });
            if (draft.family === "sentence") return startTranslationSession!({
              ...exerciseScope,
              sessionSize: typeof draft.sessionSize === "number" ? draft.sessionSize : defaultSessionLength,
            });
            const modes: TrainingMode[] = draft.family === "word-in-context" ? ["definition-to-word"] : draft.modes;
            const selection: TrainingSessionPlanScope = {
              listId: scope.listId, listType: scope.listType ?? undefined,
              cardFilter: draft.cardFilter, newReviewRatio: draft.newReviewRatio,
              trainingFilter: draft.family === "word-in-context" ? { ...focusFilter, presentationMode: "word-in-context" } : focusFilter,
              sessionSize: draft.sessionSize,
            };
            return startTrainingSession(
              userId, modes, selection, requestId, expectedRunGeneration, signal,
            );
          };
          const start = () => runRequest(sendStart, false);
          return transitionId ? await measureTrainingTransitionStage(transitionId,"training.session-start",start,
            started=>!started?"unavailable":started.runStatus==="superseded"?"superseded":started.plannedTotal===0?"empty":"ready") : await start();
        }catch(error){
          if(!operation.isCurrent())return undefined;
          if (typeof error === "object" && error !== null && "message" in error &&
              error.message === dailyExerciseLimitReached) {
            publishExerciseAllowanceChange({ userId, eventId: startRequestRef.current?.requestId ?? "", exhausted: true });
            startRequestRef.current = null;
            finishStart("daily-exercise-limit");
            return undefined;
          }
          if (typeof error === "object" && error !== null && "message" in error &&
              error.message === "training_session_superseded") {
            startRequestRef.current = null;
            reportError("training_session_superseded");
            finishStart("session-superseded");
            return undefined;
          }
          finishStart("session-error");
          if(error instanceof Error&&error.message==="training_material_unavailable"){reportError(error.message);return undefined;}
          if (error instanceof Error && error.message === "platform_request_timeout") {
            reportError("training_session_start_timeout");
            return undefined;
          }
          if(!ordinary){reportError(draft.family==="idiom"?"training_idiom_start_failed":"training_sentences_start_failed");return undefined;}
          if(error instanceof Error&&(error.message==="training_session_start_timeout"||error.message==="training_session_start_failed")){reportError(error.message);return undefined;}
          throw error;
        }
      });
      if (!operation.isCurrent() || replacement.kind === "cancelled") return false;
      if (replacement.kind === "blocked") {
        finishStart("grade-delivery-pending");
        reportError("training_grade_delivery_pending");
        return false;
      }
      const session = replacement.value;
      if (session === undefined) return false;
      if (!session) {
        reportError("training_plan_unavailable");
        finishStart("session-unavailable");
        return false;
      }
      if (session.runStatus === "superseded") {
        startRequestRef.current = null;
        reportError("training_session_superseded");
        finishStart("session-superseded");
        return false;
      }
      startRequestRef.current = null;
      if(session.runStatus==="empty" || session.plannedTotal===0){reportError(null);finishStart("empty-plan");onEmptyPlan?.(draft,options);return false;}
      onSessionReady?.(session, {
        resumeTopicFromSessionId: options?.resumeTopicFromSessionId,
        trainingId: options?.trainingId,
        sessionName,
        languageCode,
        scope,
        draft,
        focusFilter,
      });
      onPlanReady?.(session);

      reportError(null);
      if (selectedList) applyListLocally(selectedList);
      applyPreferences(draft);
      applyFocusFilter(focusFilter);
      resetQueue();
      if(!ordinary){loadStats(scope);return true;}
      let loadResult: LoadNextTrainingTurnResult;
      try {
        loadResult = await loadWord({
          scope,
          queueTurn: "new",
          scenario: draft.scenarioId,
          cardFilter: draft.cardFilter,
          focusFilter,
          trainingSessionId: session.sessionId,
          ...(transitionId ? { transitionId } : {}),
        });
      } catch (error) {
        if(!operation.isCurrent())return false;
        finishStart("selection-error");
        throw error;
      } finally {
        if(operation.isCurrent())loadStats(scope);
      }
      if(!operation.isCurrent())return false;
      if (isTrainingLoadFailure(loadResult)) (reportCardError ?? reportError)(loadResult === "card-lookup-error" ? "platform_v2_lookup_failed" : "training_load_failed");
      if (loadResult !== "loaded") finishStart(loadResult);
      return loadResult === "loaded";
    },
    [
      operations,
      applyFocusFilter,
      applyListLocally,
      applyPreferences,
      initialWordModes,
      languageCode,
      loadStats,
      loadWord,
      onPlanReady,
      onSessionReady,
      onEmptyPlan,
      onStarting,
      reportError,
      reportCardError,
      resetQueue,
      resolveList,
      ensureFreshCatalogForStart,
      dailyLimitReached,
      startIdiomSession,
      startTranslationSession,
      userId,
    ],
  );
}

export function useTrainingPilotController({
  enabled,
  presentationActive = true,
  translationTargetLanguageCode,
  interfaceLanguage,
  setupPrerequisites,
  activeScenario,
  enabledModes,
  cardFilter,
  activeListValue,
  newReviewRatio,
  sessionSize,
  focusFilter,
  listOptions,
  dictionaryOptions,
  sourceOptions,
  onCommitDraft,
  onRetry,
  initialTransitionId,
  loadTrainingScenarios = fetchTrainingScenarios,
}: PilotControllerParams) {
  const [surface, setSurface] = useState<"today" | "session">(() =>
    enabled ? "today" : "session",
  );
  const [sessionGeneration, setSessionGeneration] = useState(() =>
    enabled ? 0 : 1,
  );
  const [scenarios, setScenarios] = useState<TrainingScenario[]>([]);
  const [scenariosResolved, setScenariosResolved] = useState(false);
  const [startPending, setStartPending] = useState(false);
  const [exerciseFamily, setExerciseFamily] = useState<TrainingExerciseFamily>("meaning");
  const operations=useTrainingOperationScope("training-launch");
  const startPendingRef = useRef(false);
  const activeStartTransitionIdRef = useRef<string | null>(null);
  const initialScenarioTransitionIdRef = useRef(initialTransitionId);

  useEffect(() => () => {
    if (activeStartTransitionIdRef.current) {
      finishTrainingUserTransition(activeStartTransitionIdRef.current, "cancelled");
    }
  }, []);

  useLayoutEffect(() => {
    if (!presentationActive && activeStartTransitionIdRef.current) {
      finishTrainingUserTransition(activeStartTransitionIdRef.current, "cancelled");
      activeStartTransitionIdRef.current = null;
    }
  }, [presentationActive]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const loadScenarios = async () => {
      try {
        const loaded = await loadTrainingScenarios();
        if (!cancelled) {
          setScenarios(loaded.filter((scenario) => scenario.enabled));
        }
      } catch {
        if (!cancelled) setScenarios([]);
      } finally {
        if (!cancelled) setScenariosResolved(true);
      }
    };
    const scenarioTransitionId = initialScenarioTransitionIdRef.current;
    initialScenarioTransitionIdRef.current = undefined;
    void (scenarioTransitionId
      ? measureTrainingTransitionStage(
          scenarioTransitionId,
          "training.scenarios",
          loadScenarios,
        )
      : loadScenarios());
    return () => {
      cancelled = true;
    };
  }, [enabled, loadTrainingScenarios]);

  const status = deriveTrainingPilotSetupStatus({
    prerequisites: setupPrerequisites,
    hasAvailableLists: listOptions.length > 0 || dictionaryOptions.length > 0,
  });

  const initialDraft = selectionDraft({
    family: exerciseFamily, scenarioId: activeScenario, cardFilter,
    modes: exerciseFamily === "word-in-context" ? ["definition-to-word"] : enabledModes,
    listValue: activeListValue, newReviewRatio, sessionSize, focusFilter,
  });

  const scenarioOptions = useMemo<TrainingSetupOption[]>(() => {
    if (!scenariosResolved) return [];
    const options = scenarios
      .filter((scenario) => scenario.id === "understanding")
      .map((scenario) => ({
        value: scenario.id,
        label:
          interfaceLanguage === "nl"
            ? scenario.nameNl || scenario.nameEn
            : scenario.nameEn || scenario.nameNl || scenario.id,
        modes: scenario.cardModes.filter(isTrainingMode),
      }));
    if (platformV2IdiomExercisesEnabled()) {
      options.push({
        value: "idiom",
        label: localizedField("trainingScenarios", "idioms")[interfaceLanguage],
        modes: ["word-to-definition", "definition-to-word"],
      });
    }
    if (platformV2TranslationExercisesEnabled() && translationTargetLanguageCode) {
      options.push({ value: "sentences", label: localizedField("trainingScenarios", "sentences")[interfaceLanguage], modes: ["word-to-definition"] });
    }
    return options;
  }, [interfaceLanguage, scenarios, scenariosResolved, translationTargetLanguageCode]);

  const startSession = useCallback(
    async (draft: TrainingSetupDraft, sessionName?: string, options?:TrainingStartOptions) => {
      const scenarioSupported = isTrainingSetupDraftSupported(
        draft,
        scenarioOptions,
      );
      if (!scenariosResolved || !scenarioSupported || !isTrainingSetupMaterialAvailable(draft, listOptions, dictionaryOptions) || startPendingRef.current) {
        return false;
      }
      operations.cancel("resume");
      const operation=operations.begin("start");
      startPendingRef.current = true;
      setStartPending(true);
      if (activeStartTransitionIdRef.current) {
        finishTrainingUserTransition(activeStartTransitionIdRef.current, "cancelled");
        activeStartTransitionIdRef.current = null;
      }
      const ordinary = draft.family !== "idiom" && draft.family !== "sentence";
      const transitionId = ordinary && presentationActive ? createTrainingTransitionId() : undefined;
      if (transitionId) {
        activeStartTransitionIdRef.current = transitionId;
        beginTrainingUserTransition(transitionId, "start");
      }
      try {
        const committed = transitionId
          ? await onCommitDraft(draft, sessionName, options, transitionId, operation)
          : await onCommitDraft(draft, sessionName, options, undefined, operation);
        if(!operation.isCurrent())return false;
        if (committed) {
          setExerciseFamily(draft.family ?? "meaning");
          setSessionGeneration((generation) => generation + 1);
          setSurface("session");
        } else if (transitionId) {
          finishTrainingUserTransition(transitionId, "not-ready");
        }
        return committed;
      } catch (error) {
        if(!operation.isCurrent())return false;
        if (transitionId) finishTrainingUserTransition(transitionId, "error");
        throw error;
      } finally {
        if(operation.isCurrent()){startPendingRef.current = false;setStartPending(false);}
      }
    },
    [dictionaryOptions, listOptions, onCommitDraft, presentationActive, scenarioOptions, scenariosResolved, operations],
  );

  const continueSession = useCallback(() => {
    setSessionGeneration((generation) => generation + 1);
    setSurface("session");
  }, []);
  const resumeSession = useCallback(() => setSurface("session"), []);
  const resumeAfterValidation=useCallback(async(validate:()=>Promise<boolean>,onReady?:()=>void)=>{
    const operation=operations.begin("resume");
    if(!await validate()||!operation.isCurrent())return false;
    if(onReady)onReady();else setSurface("session");
    return true;
  },[operations]);
  const returnToToday = useCallback(() => {
    operations.cancel("resume");operations.cancel("start");startPendingRef.current=false;setStartPending(false);
    if(activeStartTransitionIdRef.current){finishTrainingUserTransition(activeStartTransitionIdRef.current,"cancelled");activeStartTransitionIdRef.current=null;}
    setSurface("today");
  }, [operations]);
  const setExerciseFamilyForResume = useCallback(
    (family: TrainingExerciseFamily) => setExerciseFamily(family),
    [],
  );

  return {
    surface,
    sessionGeneration,
    status,
    initialDraft,
    scenarioOptions,
    sourceOptions,
    startPending,
    scenarioLoading: !scenariosResolved,
    continueSession,
    resumeSession,
    resumeAfterValidation,
    returnToToday,
    setExerciseFamilyForResume,
    startSession,
    retry: onRetry,
  };
}
