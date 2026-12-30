"use client";
import { cardTranslationLanguages, withoutSourceTranslations } from "@/lib/translation/cardTranslationLanguages";
import { BackLayerScope, replaceBackLayerRoute } from "@/components/navigation/useBackLayer";
import { PickSavingContext } from "@/components/library/catalog/SavePick";
import { useAccountTrainingSetups } from "@/lib/training/setups/useAccountTrainingSetups";
import { captureLearnerSessionCleanup } from "@/lib/auth/learnerSessionCleanup";
import { useTrainingAvailability } from "@/lib/training/availability/useTrainingAvailability";
import { invalidateTrainingAvailability } from "@/lib/training/availability/cache";
import { selectionDraft } from "@/lib/training/setups/selectionDraft";
import { useWordProgress } from "@/components/words/useWordProgress";
import { useWordMapCopy } from "@/components/words/copy";
import { topicDraft, meaningPracticeDraft } from "@/components/words/progressClient";
import { isTrainingSetupDraftSupported, isTrainingSetupMaterialAvailable } from "@/lib/training/setups/availability";
import { SelectedCollection, collectionEvent, useCollectionContinuation, useFirstAccountStep } from "@/components/guest/CollectionContinuation";
import { finishCollectionEntry } from "@/lib/collections/publicDestination";
import { CollectionAlternatives } from "@/components/guest/CollectionAlternatives";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { CollectionPracticeLaunch } from "./CollectionPracticeLaunch";
import { useCollectionPreviews, type CollectionPreview } from "@/lib/collectionPreview";
import { announceStarterLanguageSelection } from "@/lib/training/setups/starterSelection";
import { selectMaterialLanguageForRestart } from "@/lib/training/material/selection";
import { ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { systemInterfaceLanguage, systemSuggestedTranslationLanguage, systemTranslationLanguage } from "@/lib/onboarding/systemLanguageDefaults";
import {languageAutonym} from "@/lib/languages/languageDisplayName";

import { localizedField } from "@/lib/i18n/catalog";

import { useTrainingOperationScope } from "./useTrainingOperationScope";
import { recoverTrainingRun } from "@/lib/training/trainingRunRecovery";
import { previewClosedTraining, type ClosedTrainingPreview } from "@/lib/training/closedTrainingSession";
import { TrainingGradeDeliveryNotice } from "./TrainingGradeDeliveryNotice";
import { TrainingSourceResult } from "@/components/words/TrainingSourceResult";
import { GameInvitation } from "./GameInvitation";
import { DailyExerciseLimit } from "./DailyExerciseLimit";
import { useDailyExerciseAllowance } from "./useDailyExerciseAllowance";
import { startTrainingDiagnostics } from "@/lib/diagnostics/client";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { useCommercialEnabled } from "@/lib/accessPolicyClient";
import { useCheckoutAvailable } from "@/lib/billing/useCheckoutAvailable";
import { PremiumOffer } from "@/components/billing/PremiumOffer";
import { fetchSandboxCatalog } from "@/lib/billing/fetchSandboxCatalog";
import { fetchLiveCatalog } from "@/lib/billing/fetchLiveCatalog";
import { fetchBillingMode } from "@/lib/billing/fetchBillingMode";
import type { SandboxAccess } from "@/lib/billing/paddleSandboxAccess";
import {CollectionSelectionContext} from '@/components/library/sharing/CollectionSelectionContext';
import {canonicalDraft as canonicalEmptyTrainingDraft} from "@/lib/training/setups/model";
import { useTrainingRunSelection, type TrainingRunSelection } from "@/lib/training/useTrainingRunSelection";
import { useUserEventHints } from "@/lib/events/userEventHints";
import { publishPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import { DefinitionLanguage } from "./v2/DefinitionLanguage";
import {CardTranslationLanguagesProvider} from "@/components/practice/article/AdditionalCardTranslation";
import { useTrainingSessionLifecycle } from "./useTrainingSessionLifecycle";
import type { TrainingSessionProgress } from "@/lib/training/sessionLifecycle";
import { formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import { applyResolvedTheme } from "@/lib/preferences/resolvedTheme";
import {TrainingStartupGate} from "./pilot/TrainingStartupGate";
import practiceTheme from "@/components/practice/ui/practiceTheme.module.css";
import { LearningLanguageWelcome } from "@/components/onboarding/LearningLanguageWelcome";
import { FirstRunWelcome, firstRunMaterialState } from "@/components/onboarding/FirstRunWelcome";
import { useLearnerConfiguration } from "@/lib/preferences/learnerConfiguration";
import { AccountMaterialProvider, useAccountMaterial } from "@/components/practice/material/AccountMaterialProvider";
import { AccountPresentationReady } from "@/components/practice/ui/AccountPresentationReady";
import { AccountCardSpacingProvider } from "@/components/practice/ui/AccountCardSpacingProvider";
import { AccountPracticeAppearanceProvider } from "@/components/practice/ui/AccountPracticeAppearanceProvider";
import { TrainingInteractionPreferencesProvider, useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";

import React from "react";
import { TrainingExclusionUndoNotice } from "./v2/TrainingExclusionUndoNotice";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const ACCEPTED_STATS_REFRESH_DELAY_MS = 1_500;
const ACCEPTED_STATS_REFRESH_MIN_INTERVAL_MS = 10_000;
import type { User } from "@supabase/supabase-js";
import { dismissGuestRegistration } from "@/lib/guest/registration";
import {GuestRegistrationTour,OnboardingProvider,OnboardingSettings} from "@/components/onboarding/Onboarding";
import {tourCopy,tourFlows,type TourTopic} from "@/lib/onboarding/model";
import { supabase } from "@/lib/supabaseClient";
import { trainingDebug } from "@/lib/trainingDebug";
import {
  createTrainingScenarioCatalog,
  fetchAvailableDictionarySources,
  fetchAvailableLearningLanguages,
  fetchTrainingFilterSources,
  fetchTrainingSessionSnapshot,
  fetchStats,
  updateActiveTrainingScope,
  type TrainingScenarioCatalog,
  type TrainingSession,
  type TrainingSessionSnapshot,
} from "@/lib/trainingService";
import type {
  ActiveTrainingScope,
  AvailableDictionarySource,
  CardFilter,
  DetailedStats,
  DictionaryEntry,
  TrainingFocusFilter,
  TrainingExerciseFamily,
  TrainingFilterSource,
  TrainingMode,
  TrainingSessionPlan,
  TrainingSessionSize,
  TrainingWord,
  WordListSummary,
  WordListType,
} from "@/lib/types";
import type {
  PlatformHeadwordGroupV2,
  PlatformIdiomExerciseSessionV2,
  PlatformTranslationExerciseSessionV2,
} from "../../../../packages/shared/types/platformV2";
import {
  fetchPlatformV2IdiomTrainingSessionSnapshot,
  startPlatformV2IdiomTrainingSession,
} from "@/lib/platform/platformV2IdiomExerciseClient";
import { fetchPlatformV2TranslationTrainingSessionSnapshot, startPlatformV2TranslationTrainingSession } from "@/lib/platform/platformV2TranslationExerciseClient";
import { useCardParams } from "@/lib/cardParams";
import {
  useTrainingPreferences,
  type ThemePreference,
} from "@/lib/training/useTrainingPreferences";
import { useTrainingAudio } from "@/lib/training/useTrainingAudio";
import { useTrainingOnboarding } from "@/lib/training/useTrainingOnboarding";
import { useTrainingActiveList } from "@/lib/training/useTrainingActiveList";
import {
  TrainingKnownUndoNotice,
  TrainingSenseCardV2Session,
} from "./v2/TrainingSenseCardV2Session";
import { TrainingUsableCandidatesExhausted } from "./v2/TrainingUsableCandidatesExhausted";
import { TrainingCardLoadingState } from "./v2/TrainingSessionState";
import { TrainingUnsupportedMode } from "./v2/TrainingUnsupportedMode";
import {
  TrainingSessionSurface,
  TrainingSessionFrame,
  type TrainingSessionNoticeInput,
} from "./v2/TrainingSessionSurface";
import sessionStyles from "./v2/TrainingSessionLayout.module.css";
import { useLatchedTranslationBuffer } from "./v2/useLatchedTranslationBuffer";
import { trainingScenarioLabel } from "./v2/trainingSessionLabels";
import {
  decideAuthoritySnapshot,
  decideResumePreflight,
} from "./trainingSessionDecisions";
import { useTrainingSessionPresentation } from "./v2/useTrainingSessionPresentation";
import { trainingSourceOption } from "@/lib/training/youtubeSources";
import { watchCatalogActivity } from "@/lib/events/watchCatalogActivity";
import { useAuthoritativeTrainingSessionPlan } from "./v2/useTrainingSessionPlan";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { useTrainingTurnSelectionPort } from "./useTrainingTurnSelectionPort";
import { useTrainingSessionAuthority, useTrainingSessionAuthorityEvents } from "./useTrainingSessionAuthority";
import { useTrainingTurnController } from "./useTrainingTurnController";
import { getTrainingCardKey } from "@/lib/training/trainingQueue";
import { TrainingDetailsDrawer } from "./TrainingDetailsDrawer";
import { TrainingMoreSenseCardV2Session, type LibraryReferenceTarget } from "./library-v2/LibrarySenseCardV2Session";
import type { FooterStatsProps } from "./FooterStats";
import { HotkeyDialog } from "./HotkeyDialog";
import { badgesKey, ignoreTrainingKey, overviewKey, readTrainingKey, trainingNativeActivationSelector, trainingShortcutCardSelector, usesNativeSpaceActivation } from "./trainingHotkeys";
import { TrainingShortcutContext } from "./TrainingShortcutContext";
import { TrainingMediaPinsProvider } from "./TrainingMediaPins";
import { useTrainingShortcutPreferences } from "@/lib/preferences/useTrainingShortcutPreferences";
import { projectPlatformV2SenseContent } from "@/lib/platform/projections/platformV2SenseContent";
import { GlobalAssistantContextProvider, useGlobalAssistantContext } from "./wordlist/GlobalAssistantContext";
import { librarySelectionToTraining } from "@/lib/vocabulary/libraryTrainingHandoff";
import { prepareImportCollection, type KeyedEditorDraft } from "./wordlist/dictionarySearchTabState";
import { GlobalAssistantPanel } from "./wordlist/GlobalAssistantPanel";
import { AssistantShortcutContext } from "@/components/navigation/AssistantShortcutContext";
import { AssistantLauncherContext } from "@/components/navigation/AppUtilityNav";
import { appDestinationLabel } from "@/components/navigation/AppDestinationNav";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { useWordGames } from "@/components/navigation/useWordGames";
import { AppFrame } from "@/components/navigation/AppFrame";
import { DevDatabaseWarning } from "@/components/DevDatabaseWarning";
import { hasEditorialCollections } from "@/components/library/catalog/model";
import { materialLearningLanguages } from "@/lib/training/material/selection";
import { updateUserPreferences } from "@/lib/trainingService";
import { LearningLanguageSwitcher } from "@/components/navigation/LearningLanguageSwitcher";
import { LibraryDestination, type LibraryTab } from "@/components/navigation/LibraryDestination";
import { AppReleaseContext } from "@/components/releases/AppReleaseContext";
import { useAppRelease } from "@/components/releases/useAppRelease";
import { SettingsDestination } from "@/components/navigation/SettingsDestination";
import { ReadingPreferencesProvider } from "@/components/reading/ReadingPreferencesProvider";
import { TrainingHistoryDestination } from "@/components/navigation/TrainingHistoryDestination";
import { StatisticsDestination } from "@/components/navigation/StatisticsDestination";
import {
  AccountTrainingTodaySetup,
  type SavedTrainingEditIntent,
  DEFAULT_SESSION_SIZE,
  type TrainingMaterialIntent,
  type TrainingSetupDraft,
} from "./pilot/TrainingTodaySetup";
import { TrainingIdiomSession } from "./pilot/TrainingIdiomSession";
import { TrainingSentenceSession } from "./pilot/TrainingSentenceSession";
import {trainingFilterKey} from "@/lib/training/trainingFilterIdentity";
import {trainingExtensionOptions} from "@/lib/training/trainingExtensionOptions";
import {
  useCommitTrainingPilotDraft,
  useTrainingPilotController,
} from "./pilot/useTrainingPilotController";
import {
  clearTrainingSessionResume,
  canRestoreTraining,
  parkTrainingSession,
  readTrainingSessionResume,
  type TrainingSessionResumeRecord,
  writeTrainingSessionResume,
} from "@/lib/training/sessionResumeStore";
import {
  BILLING_SETTINGS_DESTINATION,
  TRAINING_HISTORY_DESTINATION,
  type AppDestination, type ProgressLocation,
} from "@/components/navigation/appDestination";
import {
  type OnboardingLanguage,
} from "@/lib/onboardingI18n";
import {
  beginTrainingUserTransition,
  createTrainingTransitionId,
  markTrainingEntryPresentationStarted,
  registerTrainingEntryTransition,
} from "@/lib/training/trainingTransitionTiming";
import type { TrainingStartupSnapshot } from "@/lib/training/trainingStartupSnapshot";
import { isCurrentTrainingReadinessRequest } from "@/lib/training/trainingReadiness";

type Props = {
  invitationCode?:string|null;
  onInvitationConsumed?:()=>void;
  user: User;
  startupSnapshot: TrainingStartupSnapshot;
  destination?: AppDestination;
  progress?: ProgressLocation;
  onRequestDestination: (destination: AppDestination, progress?: ProgressLocation, mode?: "replace") => void;
  onExitSettings?: () => void;
  onReturnFromHistory?: () => void;
  onNavigationBlockedChange?: (blocked: boolean) => void;
  navigationGuardBlocked?: boolean;
  trainingTodaySetupEnabled?: boolean;
};

const DEFAULT_LANGUAGE_OPTIONS = [{ value: "nl", label: languageAutonym("nl") }];

const DEFAULT_TRAINING_FOCUS_FILTER: TrainingFocusFilter = {
  dateWindow: "all",
};

const fallbackLanguageLabel = (code: string) =>
  code ? code.toUpperCase() : getUiMessages("en").common.unknownLanguage;

export function TrainingScreen(props: Props) {
  // A new language starts a fresh set of reads and discards stale search,
  // editor and assistant intents. Keep the route and Library tab outside it.
  const [selection, setSelection] = useState<{owner:string; revision:number; snapshot:TrainingStartupSnapshot}>();
  const libraryTab = useRef<LibraryTab>("words");
  const collectionIds = useRef(new Map<string, string>());
  const selected = selection?.owner === props.user.id ? selection.snapshot : undefined;
  return (
    <ReadingPreferencesProvider userId={props.user.id}>
      <TrainingInteractionPreferencesProvider userId={props.user.id} startupSize={props.startupSnapshot.preferences.preferences?.defaultSessionSize}><AccountPracticeAppearanceProvider userId={props.user.id}>
        <AccountCardSpacingProvider userId={props.user.id}><AccountPresentationReady language={props.startupSnapshot?.interfaceLanguage}><AccountMaterialProvider userId={props.user.id}>
          <GlobalAssistantContextProvider key={JSON.stringify([props.user.id, selection?.revision])}>
            <TrainingScreenContent {...props} startupSnapshot={selected ?? props.startupSnapshot}
              libraryTab={libraryTab} collectionIds={collectionIds.current} onSwitchLanguage={snapshot => setSelection(previous => ({owner:props.user.id,revision:(previous?.revision ?? 0)+1,snapshot}))} />
          </GlobalAssistantContextProvider>
        </AccountMaterialProvider></AccountPresentationReady></AccountCardSpacingProvider>
      </AccountPracticeAppearanceProvider></TrainingInteractionPreferencesProvider>
    </ReadingPreferencesProvider>
  );
}

// Include the game styles in the initial CSS graph, even on a resumed session.
// The development-only branch is eliminated from production builds.
const GameHost = React.lazy(() => import("@/app/games/host"));

function TrainingScreenContent({
  onSwitchLanguage, libraryTab, collectionIds,
  invitationCode,
  onInvitationConsumed,
  user,
  startupSnapshot,
  destination = "training",
  progress = {view:"statistics"},
  onRequestDestination,
  onExitSettings,
  onReturnFromHistory,
  onNavigationBlockedChange,
  navigationGuardBlocked = false,
  trainingTodaySetupEnabled = process.env
    .NEXT_PUBLIC_TRAINING_TODAY_SETUP_V1 === "true",
}: Props & {
  libraryTab: React.MutableRefObject<LibraryTab>;
  collectionIds: Map<string, string>;
  onSwitchLanguage: (snapshot: TrainingStartupSnapshot) => void;
}) {
  useEffect(() => startTrainingDiagnostics(user.id, () => authenticatedJsonHeaders(user.id)), [user.id]);
  const wordMapCopy = useWordMapCopy();
  const previewCollections = useCollectionPreviews();
  const [catalogRequest, setCatalogRequest] = useState<{ownerId: string; language: string; tab?: "words"; listId?: string; pickId?: string} | null>(null);
  const feedbackOrigin = useRef<string>();
  const [feedbackDraft, setFeedbackDraft] = useState<{ section: "feedback"; userId: string; text: string; origin: AppDestination }>();
  const previousDestination = useRef(destination);
  useEffect(() => {
    if (previousDestination.current === "settings" && destination !== "settings") setFeedbackDraft(undefined);
    previousDestination.current = destination;
  }, [destination]);
  useEffect(() => {
    if (destination !== "settings") feedbackOrigin.current = destination;
  }, [destination]);
  const {
    transitionId: initialTransitionId,
    interfaceLanguage: initialInterfaceLanguage,
    preferences: initialPreferences,
  } = startupSnapshot;
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const billingDestination = destination === BILLING_SETTINGS_DESTINATION;
  const settingsActive = destination === "settings" || billingDestination;
  const historyBackgroundRef = useRef<AppDestination>(destination === "history" ? "training" : destination);
  if (destination !== "history") historyBackgroundRef.current = destination;
  const previousDestinationRef = useRef(destination);
  const returnedToTraining =
    destination === "training" && previousDestinationRef.current !== "training";

  useEffect(() => {
    const previousDestination = previousDestinationRef.current;
    previousDestinationRef.current = destination;
    if (
      previousDestination !== TRAINING_HISTORY_DESTINATION ||
      destination !== "training"
    ) {
      return;
    }
    const frame = window.requestAnimationFrame(() =>
      historyButtonRef.current?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [destination]);

  const trainingScenarioCatalogRef = useRef<TrainingScenarioCatalog | null>(
    null,
  );
  if (!trainingScenarioCatalogRef.current) {
    trainingScenarioCatalogRef.current = createTrainingScenarioCatalog();
  }
  const trainingScenarioCatalog = trainingScenarioCatalogRef.current;
  const { wordId, devMode } = useCardParams();
  const [currentWord, setCurrentWord] = useState<TrainingWord | null>(null);
  const [presentedCard, setPresentedCard] = useState<import("./v2/useCurrentTrainingCard").PresentedTrainingCard | null>(null);
  const [activeExerciseFamily, setActiveExerciseFamily] =
    useState<TrainingExerciseFamily>("meaning");
  const [idiomSession, setIdiomSession] =
    useState<PlatformIdiomExerciseSessionV2 | null>(null);
  const [sentenceSession, setSentenceSession] = useState<PlatformTranslationExerciseSessionV2 | null>(null);
  const { selection: runSelection, latch: latchRunSelection, release: releaseRunSelection, owns:ownsRunSelection } = useTrainingRunSelection();
  const { preferences: { defaultSessionSize } } = useTrainingInteractions();
  const [explicitSessionSize, setSessionSize] = useState<TrainingSessionSize>();
  const setupSessionSize = explicitSessionSize ?? defaultSessionSize;
  const [sessionPlannedTotal, setSessionPlannedTotal] = useState<number | null>(
    null,
  );
  const reconciledSessionPlanRef = useRef<{ sessionId: string; revision: number } | null>(null);
  const [latchedSessionPlan, setLatchedSessionPlan] =
    useState<TrainingSessionPlan | null>(null);
  const [sessionConsumedCardKeys, setSessionConsumedCardKeys] = useState<
    string[]
  >([]);
  const [sessionCompletedActions, setSessionCompletedActions] = useState(0);
  const [trainingSessionId, setTrainingSessionId] = useState<string | null>(
    null,
  );
  // The first card load waits for a possible server-backed session resume. A
  // missing or stale resume record is resolved immediately and preserves the
  // ordinary first-use flow.
  const [sessionResumeResolved, setSessionResumeResolved] = useState(
    () => !trainingTodaySetupEnabled,
  );
  // The saved scope becomes authoritative before first-card selection finishes.
  const [sessionResumeScopeResolved, setSessionResumeScopeResolved] =
    useState(() => !trainingTodaySetupEnabled);
  const [sessionResumeRecord, setSessionResumeRecord] = useState<
    TrainingSessionResumeRecord | null | undefined
  >(() => (trainingTodaySetupEnabled ? undefined : null));
  const [closedPreview, setClosedPreview] = useState<ClosedTrainingPreview | null>(null);
  const [sessionDisplayName, setSessionDisplayName] = useState<string | undefined>();
  const [sessionResumeError, setSessionResumeError] = useState(false);
  const [sessionReplacementWarning, setSessionReplacementWarning] =
    useState(false);
  const accountMaterial = useAccountMaterial();
  const learnerConfiguration = useLearnerConfiguration(user.id);
  const [homeStartupSettled, setHomeStartupSettled] = useState(false);
  const handleHomeStartupReady = useCallback(() => setHomeStartupSettled(true), []);
  const assistantTrainingFacts = useRef<import("@/lib/platform/personalCardAssistantContract").TrainingScreenFacts | null>(null);
  const [openTrainingEditor, setOpenTrainingEditor] = useState(false);
  const [platformProgressActionPending, setPlatformProgressActionPending] =
    useState(false);
  const sessionResumeAttemptedRef = useRef(false);
  const materialSetupRequested = useRef(false);
  const recoveryOperations=useTrainingOperationScope(user.id);
  const trainingSessionIdRef = useRef<string | null>(null);
  const [sessionTrainingId, setSessionTrainingId] = useState<string | undefined>();
  const [emptyTraining,setEmptyTraining]=useState<{trainingId:string;message:string;canReviewAhead?:boolean;draftKey?:string}|undefined>();
  const completionDraftRef = useRef<TrainingSetupDraft | null>(null);
  const sessionAuthority = useTrainingSessionAuthority({
    userId:user.id,
    read: async (sessionId) => {
      if(activeExerciseFamily==="idiom" || activeExerciseFamily==="sentence"){
        const snapshot=activeExerciseFamily==="idiom"
          ? await fetchPlatformV2IdiomTrainingSessionSnapshot(user.id,sessionId)
          : await fetchPlatformV2TranslationTrainingSessionSnapshot(user.id,sessionId);
        if (!snapshot) return {kind:"unavailable"};
        if(snapshot.runStatus==="superseded")return {kind:"superseded"};
        return {kind:"active",commit:()=>{
          if(snapshot.exerciseFamily==="idiom")setIdiomSession(current=>current?.sessionId===sessionId ? {...snapshot,completedActions:Math.max(current.completedActions,snapshot.completedActions)} : current);
          else setSentenceSession(current=>current?.sessionId===sessionId ? {...snapshot,completedActions:Math.max(current.completedActions,snapshot.completedActions)} : current);
        }};
      }
      const snapshot = await fetchTrainingSessionSnapshot(user.id, sessionId);
      const decision = decideAuthoritySnapshot(snapshot, sessionId, reconciledSessionPlanRef.current);
      if (!snapshot || decision.kind === "unavailable") return {kind:"unavailable"};
      if (decision.kind === "superseded") return decision;
      if (decision.kind !== "replan") return {kind:"active"};
      return {kind:"replan",revision:decision.revision,
        reconcile: async () => {
          resetFocusQueueState();
          setLatchedSessionPlan(snapshot);
          setSessionPlannedTotal(snapshot.plannedTotal);
          setSessionConsumedCardKeys(snapshot.members.filter(member=>member.consumedAt).map(member=>`${member.entryId}:${member.cardTypeId}`));
          setSessionCompletedActions(snapshot.completedActions ?? 0);
          setCurrentWord(null);
          const result = await loadNextWord({trainingSessionId:sessionId});
          return result === "loaded" || result === "session-complete";
        },
        commit: () => { reconciledSessionPlanRef.current={sessionId,revision:decision.revision}; },
      };
    },
    onSuperseded: () => handleTrainingSessionSuperseded(),
  });
  const {checking:sessionAuthorityChecking,refreshing:sessionAuthorityRefreshing,
    reset:resetSessionAuthority,validate:validateTrainingSessionAuthority} = sessionAuthority;
  const specializedSessionId=activeExerciseFamily==="idiom" ? idiomSession?.sessionId : activeExerciseFamily==="sentence" ? sentenceSession?.sessionId : null;
  useLayoutEffect(()=>{
    if(specializedSessionId)resetSessionAuthority(specializedSessionId);
  },[specializedSessionId,resetSessionAuthority]);
  const replaceTrainingSessionId = useCallback((sessionId: string | null) => {
    resetSessionAuthority(sessionId);
    trainingSessionIdRef.current = sessionId;
    setTrainingSessionId(sessionId);
  }, [resetSessionAuthority]);
  const platformProgressActionTokenRef = useRef<object | null>(null);
  const handlePlatformProgressActionPendingChange = useCallback(
    (pending: boolean, token: object) => {
      if (pending) {
        platformProgressActionTokenRef.current = token;
        setPlatformProgressActionPending(true);
        return;
      }
      if (platformProgressActionTokenRef.current !== token) return;
      platformProgressActionTokenRef.current = null;
      setPlatformProgressActionPending(false);
    },
    [],
  );
  const resetPlatformProgressActionPending = useCallback(() => {
    platformProgressActionTokenRef.current = null;
    setPlatformProgressActionPending(false);
  }, []);
  const componentMountedRef = useRef(true);
  useEffect(() => {
    componentMountedRef.current = true;
    return () => {
      componentMountedRef.current = false;
      trainingSessionIdRef.current = null;
    };
  }, []);
  const {
    activeScenario: setupActiveScenario,
    audioQuality,
    cardFilter: setupCardFilter,
    enabledModes: setupEnabledModes,
    language,
    newReviewRatio: setupNewReviewRatio,
    themePreference,
    translationLang,
    secondaryTranslationLang,
    setActiveScenario,
    setLanguage,
    setCardFilter: setCardFilterPreference,
    setEnabledModes,
    setNewReviewRatio,
    setTheme,
    setTranslationLang,
    setSecondaryTranslationLang,
  } = useTrainingPreferences(
    user?.id,
    initialTransitionId,
    initialPreferences,
  );
  const activeScenario = runSelection?.scenarioId ?? setupActiveScenario;
  const enabledModes = runSelection?.modes ?? setupEnabledModes;
  const cardFilter = runSelection?.cardFilter ?? setupCardFilter;
  const newReviewRatio = runSelection?.newReviewRatio ?? setupNewReviewRatio;
  const sessionSize = runSelection?.sessionSize ?? setupSessionSize;
  const [setupTrainingLanguage, setCurrentTrainingLanguage] = useState(language);
  const [chosenTrainingLanguage, setChosenTrainingLanguage] = useState<{ owner: string; code: string }>();
  const [firstRunGuide, setFirstRunGuide] = useState(false);
  const [languageConfirmation, setLanguageConfirmation] = useState<{
    owner: string;
    code: string;
    status: "saving" | "welcoming";
  }>();
  const currentTrainingLanguage = runSelection?.languageCode ?? setupTrainingLanguage;
  // A different catalogue may be needed to start a saved recipe. It cannot
  // take ownership of the running session until Start returns a nonempty plan.
  const [candidate, setCandidate] = useState<{sessionId:string; language:string}>();
  const continuation = useCollectionContinuation(learnerConfiguration.ready, Boolean(learnerConfiguration.learningLanguageChoices));
  const [entryStatus, setEntryStatus] = useState<"pending" | "started" | "dismissed">("pending");
  const entry = entryStatus === "pending" && destination === "training" ? continuation : null;
  useFirstAccountStep(entryStatus === "started" ? continuation : null, trainingSessionId, sessionCompletedActions);
  const catalogLanguage = entry?.language ?? (candidate && candidate.sessionId === runSelection?.sessionId && destination === "training"
    ? candidate.language : currentTrainingLanguage);
  const targetsFor = (source: string) => cardTranslationLanguages(source, translationLang, secondaryTranslationLang);
  const trainingTargets = targetsFor(currentTrainingLanguage);
  const setupTarget = targetsFor(catalogLanguage).primary;
  const games = useWordGames(user.id, destination, onRequestDestination, currentTrainingLanguage === "nl");
  const gamesActive = games.active;
  const visibleDestination = gamesActive ? "games" : destination === "history"
    ? historyBackgroundRef.current : destination;

  const [trainingLanguageOptions, setTrainingLanguageOptions] = useState(
    DEFAULT_LANGUAGE_OPTIONS,
  );
  const [trainingLanguageCodes, setTrainingLanguageCodes] = useState<string[]>(
    [],
  );
  const [trainingLanguagesResolved, setTrainingLanguagesResolved] =
    useState(false);
  const [trainingLanguagesCatalogError, setTrainingLanguagesCatalogError] =
    useState(false);
  const [trainingLanguagesRetryGeneration, setTrainingLanguagesRetryGeneration] =
    useState(0);
  const trainingLanguageManuallyChangedRef = useRef(false);
  const languageHydrationPendingRef = useRef(false);
  const languageHydrationObservedNotReadyRef = useRef(false);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    setTrainingLanguagesResolved(false);
    setTrainingLanguagesCatalogError(false);

    const loadTrainingLanguages = async () => {
      try {
        const languages = await fetchAvailableLearningLanguages(user.id);
        if (cancelled) return;

        const options = languages.map((item) => ({
          value: item.code,
          label: item.label || fallbackLanguageLabel(item.code),
        }));
        setTrainingLanguageCodes(languages.map((item) => item.code));
        const withCurrent = options.some(
          (option) => option.value === currentTrainingLanguage,
        )
          ? options
          : [
              ...options,
              {
                value: currentTrainingLanguage,
                label: fallbackLanguageLabel(currentTrainingLanguage),
              },
            ];
        setTrainingLanguageOptions(
          withCurrent.length ? withCurrent : DEFAULT_LANGUAGE_OPTIONS,
        );
      } catch {
        if (!cancelled) setTrainingLanguagesCatalogError(true);
      } finally {
        if (!cancelled) setTrainingLanguagesResolved(true);
      }
    };

    void loadTrainingLanguages();
    return () => {
      cancelled = true;
    };
  }, [currentTrainingLanguage, trainingLanguagesRetryGeneration, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    let revision = 0;
    const loadFilterSources = async () => {
      const request = ++revision;
      const sources = await fetchTrainingFilterSources(user.id);
      if (!cancelled && request === revision) {
        setTrainingFilterSources({ owner: user.id, sources });
      }
    };

    void loadFilterSources();
    const refresh = watchCatalogActivity(loadFilterSources);
    return () => {
      cancelled = true;
      refresh.dispose();
    };
  }, [user?.id]);

  const [setupFocusFilter, setTrainingFocusFilter] =
    useState<TrainingFocusFilter>(DEFAULT_TRAINING_FOCUS_FILTER);
  const [trainingFilterSources, setTrainingFilterSources] = useState<{
    owner: string; sources: TrainingFilterSource[];
  }>();
  const [dictionaryCatalog, setDictionaryCatalog] = useState<{
    key: string;
    sources: AvailableDictionarySource[];
    status: "pending" | "ready";
  }>({ key: "", sources: [], status: "pending" });
  useEffect(() => {
    if (!user?.id || !catalogLanguage) return;
    let cancelled = false;
    const key = `${user.id}:${catalogLanguage}`;
    setDictionaryCatalog({ key, sources: [], status: "pending" });
    void fetchAvailableDictionarySources({
      userId: user.id,
      trainingOnly: true,
      languageCode: catalogLanguage,
    }).then((sources) => {
      if (!cancelled) setDictionaryCatalog({ key, sources, status: "ready" });
    });
    return () => { cancelled = true; };
  }, [catalogLanguage, user?.id]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailSelection, setDetailSelection] = useState<{
    entryId: string;
    headword: string;
    contentLanguageCode?: string;
    trainingGuard?: import("./library-v2/trainingArticleGuard").TrainingArticleGuard;
    currentCard?: import("@/lib/platform/trainingCurrentCardClient").CurrentTrainingCardContext;
    referenceTarget?: LibraryReferenceTarget;
  } | null>(null);
  const libraryAssistantContext = useGlobalAssistantContext();

  const [assistantVisibility, setAssistantVisibility] = useState<"unused" | "open" | "closed">("unused");
  const assistantOpen = assistantVisibility === "open";
  const assistantOpener = useRef<HTMLElement | null>(null);
  const [shortcutHost, setShortcutHost] = useState<HTMLDivElement | null>(null);
  const [shortcutOwner, setShortcutOwner] = useState<string | null>(null);
  const activeShortcut = useRef<{owner:string; dismiss:() => void} | null>(null);
  const resumeShortcut = useRef<((opener:HTMLButtonElement) => boolean) | null>(null);
  const attachShortcut = React.useCallback((owner: string, opener: HTMLElement | null, dismiss: () => void,
    resume: (opener:HTMLButtonElement) => boolean) => {
    resumeShortcut.current = resume;
    if (activeShortcut.current?.owner !== owner) activeShortcut.current?.dismiss();
    activeShortcut.current = {owner, dismiss};
    assistantOpener.current = opener;
    setShortcutOwner(owner);
    setAssistantVisibility("open");
    return () => {
      if (activeShortcut.current?.owner !== owner) return;
      activeShortcut.current = null;
      setShortcutOwner(null);
      setAssistantVisibility("closed");
    };
  }, []);
  const showGeneralAssistant = () => {
    const shortcut = activeShortcut.current;
    activeShortcut.current = null;
    resumeShortcut.current = null;
    shortcut?.dismiss();
    setShortcutOwner(null);
    setAssistantVisibility("open");
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#global-assistant-panel[data-open="true"] [data-card-header-close]')?.focus({preventScroll:true}));
  };
  const closeAssistant = () => {
    activeShortcut.current?.dismiss();
    setAssistantVisibility("closed");
    requestAnimationFrame(() => {
      if (document.getElementById("global-assistant-panel")?.dataset.open === "true") return;
      const opener = assistantOpener.current;
      const visibleLauncher = opener?.getClientRects().length ? opener :
        Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tour="global-assistant"]'))
          .find(button => button.getClientRects().length > 0);
      visibleLauncher?.focus({ preventScroll: true });
    });
  };
  const [detailInitialGroup, setDetailInitialGroup] =
    useState<PlatformHeadwordGroupV2 | null>(null);
  const [onboardingNavigation,setOnboardingNavigation]=useState(0);
  const [restartWizard,setRestartWizard]=useState<{ start:()=>void; language:string } | null>(null);
  const [deferredReplayLanguage, setDeferredReplayLanguage] = useState<string | null>(null);
  const [onboardingSection,setOnboardingSection]=useState<"onboarding"|"languages"|"appearance"|undefined>();
  const [onboardingSearch,setOnboardingSearch]=useState<{key:string;query:string}|null>(null);
  const [historyMeaningIntent,setHistoryMeaningIntent]=React.useState<import('@/components/navigation/LibraryDestination').LibraryNavigationIntent|null>(null);
  function openAssistantDrafts(drafts: KeyedEditorDraft[], contentLanguageCode: string, query: string) {
    if (!drafts.length || navigationBlocked || navigationGuardBlocked) return false;
    setHistoryMeaningIntent({key: crypto.randomUUID(), ownerId: user.id, editorDrafts: drafts, query, contentLanguageCode});
    onRequestDestination("library");
    closeAssistant();
    return true;
  }
  const [materialSetupIntent, setMaterialSetupIntent] =
    useState<TrainingMaterialIntent | null>(null);
  const [savedPickIntent, setSavedPickIntent] = useState<{userId:string; trainingId:string}>();
  const [savedTrainingEditIntent, setSavedTrainingEditIntent] = useState<SavedTrainingEditIntent | null>(null);
  const consumeSavedTrainingEditIntent = useCallback((intent: SavedTrainingEditIntent) => {
    setSavedTrainingEditIntent(current => current === intent ? null : current);
  }, []);
  const [stats, setStats] = useState<DetailedStats>({
    newWordsToday: 0,
    newCardsToday: 0,
    learningStartedToday: 0,
    graduatedNewWordsToday: 0,
    dailyNewLimit: 10,
    reviewWordsDone: 0,
    reviewCardsDone: 0,
    reviewWordsDue: 0,
    reviewCardsDue: 0,
    totalWordsLearned: 0,
    totalWordsInList: 2000,
  });
  const [statsReadiness, setStatsReadiness] = useState<{
    key: string;
    status: "pending" | "ready" | "error";
  }>({ key: "", status: "pending" });
  const statsInitialFetchPendingRef = useRef(true);
  // Fixed Y value for HERHALING counter - set once at session start, never changes
  const [initialReviewDue, setInitialReviewDue] = useState<number | null>(null);
  const [showHotkeys, setShowHotkeys] = useState(false);
  const [showShortcutBadges, setShowShortcutBadges] = useState(false);
  const shortcutPreferences = useTrainingShortcutPreferences(user.id);
  const shortcutBindings = shortcutPreferences.bindings;
  const openHotkeys = useCallback(() => setShowHotkeys(true), []);
  const { playAudio, unlockAudio } = useTrainingAudio();

  const {
    completeOnboarding,
    markOnboardingCompleted,
    setOnboardingLanguageChoice,
    onboardingCompleted,
    onboardingLang,
    languageSaving,
    retryLanguageSave,
    saveOnboardingLanguageChoice,
    showLanguageSelection,
  } = useTrainingOnboarding({
    userId: user?.id,
    interfaceLanguage: learnerConfiguration.learningLanguageChoices !== null && !initialPreferences.preferences.onboardingLanguage
      ? systemInterfaceLanguage(typeof navigator === "undefined" ? null : navigator.language)
      : initialInterfaceLanguage,
    preferences: initialPreferences.preferences,
    languageInitializationReady: learnerConfiguration.ready,
  });

  useEffect(() => {
    if (devMode) {
      trainingDebug.log("[Training] Dev mode enabled: URL params are active.");
    }
  }, [devMode]);

  useEffect(() => {
    if (!currentWord) return;
    trainingDebug.log(
      `[Training] First encounter: ${currentWord.headword}`,
      currentWord.isFirstEncounter,
    );
  }, [currentWord, currentWord?.id]);

  const trainingFocusFilter = runSelection?.focusFilter ?? setupFocusFilter;
  const trainingFocusFilterKey = trainingFilterKey(trainingFocusFilter);

  const {
    activeList: setupActiveList,
    activeListValue: setupActiveListValue,
    applyListLocal,
    availableLists,
    rememberTrainingReferences,
    selectionSaving,
    ensureFreshCatalogForStart,
    readableLists: readableCatalogLists,
    handleListsUpdated: refreshListsAfterUpdate,
    activeTrainingScope,
    hydratedLanguage,
    listCatalogStatus,
    listHydrated,
    listOptions,
    persistListChange,
    refreshAvailableLists,
    resolveListValue,
    wordListId: setupWordListId,
    wordListLabel: setupWordListLabel,
    wordListType: setupWordListType,
  } = useTrainingActiveList({
    userId: user?.id,
    language: catalogLanguage,
    showSettings: destination === "library",
    initialTransitionId,
    interfaceLanguage: onboardingLang,
  });
  const readableLists=readableCatalogLists??availableLists;
  const wordListId = runSelection ? runSelection.listId : setupWordListId;
  const wordListType = runSelection ? runSelection.listType : setupWordListType;
  const activeList = runSelection
    ? readableLists.find(list => list.id === wordListId && list.type === wordListType) ?? null
    : setupActiveList;
  const wordListLabel = runSelection ? activeList?.name ?? runSelection.listLabel ?? "" : setupWordListLabel;
  const activeListValue = runSelection
    ? wordListId ? `${wordListType ?? "curated"}:${wordListId}` : ""
    : setupActiveListValue;
  const currentStatsScopeKey = JSON.stringify([
    user?.id ?? "",
    currentTrainingLanguage,
    enabledModes,
    wordListId ?? null,
    wordListType ?? null,
  ]);

  const appliedDefaultScenarioListRef = useRef<string | null>(null);
  const lastAppliedActiveTrainingScopeRef = useRef<ActiveTrainingScope | null>(
    null,
  );
  const localTrainingPreferencesRef = useRef({
    activeScenario: setupActiveScenario, cardFilter: setupCardFilter,
    enabledModes: setupEnabledModes, newReviewRatio: setupNewReviewRatio,
  });
  localTrainingPreferencesRef.current = {
    activeScenario: setupActiveScenario, cardFilter: setupCardFilter,
    enabledModes: setupEnabledModes, newReviewRatio: setupNewReviewRatio,
  };

  const enabledModesKey = enabledModes.join("|");

  // Ref to prevent race conditions: track if initial load has been done
  const initialLoadDone = useRef(false);
  const statsRequestGenerationRef = useRef(0);
  const statsRequestedKeyRef = useRef("");
  const statsPendingRequestsRef = useRef(
    new Map<
      string,
      { userId: string; scopeKey: string; generation: number }
    >(),
  );
  const currentPendingStatsRequest =
    statsPendingRequestsRef.current.get(currentStatsScopeKey);
  const statsCurrentContextRef = useRef({
    userId: user?.id ?? "",
    scopeKey: currentStatsScopeKey,
    generation: 0,
    mounted: true,
  });
  statsCurrentContextRef.current = {
    userId: user?.id ?? "",
    scopeKey: currentStatsScopeKey,
    generation:
      currentPendingStatsRequest?.generation ??
      statsRequestGenerationRef.current,
    mounted: componentMountedRef.current,
  };
  const lastAppliedTrainingFocusFilterKey = useRef(trainingFocusFilterKey);
  const lastReloadedLanguageModeScopeRef = useRef(
    `${currentTrainingLanguage}|${enabledModesKey}`,
  );

  // Get the current mode for the active card (from the card itself, or fallback to first enabled mode)
  const currentMode: TrainingMode =
    currentWord?.mode ?? enabledModes[0] ?? "word-to-definition";
  const v2SessionMode =
    currentMode === "word-to-definition" ||
    currentMode === "definition-to-word" ||
    currentMode === "listen-recognize"
      ? currentMode
      : null;
  const v2SessionOwned = Boolean(v2SessionMode && currentWord);

  const persistCurrentTrainingScope = useCallback(
    (
      overrides: {
        listId?: string | null;
        listType?: WordListType | null;
        activeScenario?: string;
        cardFilter?: CardFilter;
        modesEnabled?: TrainingMode[];
        newReviewRatio?: number;
      } = {},
    ) => {
      if (!user?.id) return;
      void updateActiveTrainingScope({
        userId: user.id,
        languageCode: currentTrainingLanguage,
        listId: overrides.listId ?? wordListId,
        listType: overrides.listType ?? wordListType,
        activeScenario: overrides.activeScenario ?? activeScenario,
        cardFilter: overrides.cardFilter ?? cardFilter,
        modesEnabled: overrides.modesEnabled ?? enabledModes,
        newReviewRatio: overrides.newReviewRatio ?? newReviewRatio,
      });
    },
    [
      activeScenario,
      cardFilter,
      currentTrainingLanguage,
      enabledModes,
      newReviewRatio,
      user?.id,
      wordListId,
      wordListType,
    ],
  );

  const loadStats = useCallback(
    async (
      scope?: { listId?: string | null; listType?: WordListType | null },
      logContext?: string,
    ) => {
      if (!user?.id) return;
      const effectiveListId = scope?.listId ?? wordListId;
      const effectiveListType = scope?.listType ?? wordListType;
      const scopeKey = JSON.stringify([
        user.id,
        currentTrainingLanguage,
        enabledModes,
        effectiveListId ?? null,
        effectiveListType ?? null,
      ]);
      const pendingRequest = statsPendingRequestsRef.current.get(scopeKey);
      if (pendingRequest) {
        // Returning to a scope whose read is still in flight should adopt that
        // exact request. Otherwise its response remains fenced as stale while
        // the dedupe guard prevents a replacement request from starting.
        statsRequestedKeyRef.current = scopeKey;
        statsCurrentContextRef.current = {
          ...pendingRequest,
          mounted: componentMountedRef.current,
        };
        setStatsReadiness({ key: scopeKey, status: "pending" });
        return;
      }
      statsInitialFetchPendingRef.current = false;
      const generation = (statsRequestGenerationRef.current += 1);
      const request = {
        userId: user.id,
        scopeKey,
        generation,
      };
      statsPendingRequestsRef.current.set(scopeKey, request);
      statsRequestedKeyRef.current = request.scopeKey;
      statsCurrentContextRef.current = {
        userId: request.userId,
        scopeKey: request.scopeKey,
        generation: request.generation,
        mounted: componentMountedRef.current,
      };
      setStatsReadiness({ key: request.scopeKey, status: "pending" });
      let fresh: DetailedStats;
      try {
        fresh = await fetchStats(
          user.id,
          enabledModes,
          {
            listId: effectiveListId ?? undefined,
            listType: effectiveListType ?? undefined,
          },
          logContext,
        );
      } catch (error) {
        console.warn("[Training] Stats request failed before returning data.", {
          context: logContext ?? "unspecified",
          errorName: error instanceof Error ? error.name : "non-error",
        });
        if (
          componentMountedRef.current &&
          isCurrentTrainingReadinessRequest(
            request,
            statsCurrentContextRef.current,
          )
        ) {
          setStatsReadiness({ key: request.scopeKey, status: "error" });
        }
        return;
      } finally {
        if (
          statsPendingRequestsRef.current.get(request.scopeKey)?.generation ===
          request.generation
        ) {
          statsPendingRequestsRef.current.delete(request.scopeKey);
        }
      }
      if (
        !componentMountedRef.current ||
        !isCurrentTrainingReadinessRequest(
          request,
          statsCurrentContextRef.current,
        )
      ) return;

      const totalReviewDue = fresh.reviewCardsDone + fresh.reviewCardsDue;
      setInitialReviewDue((previous) => previous ?? totalReviewDue);
      setStats(fresh);
      setStatsReadiness({ key: request.scopeKey, status: "ready" });
    },
    [user?.id, currentTrainingLanguage, enabledModes, wordListId, wordListType],
  );

  const selectionPort = useTrainingTurnSelectionPort({
    userId: user.id,
    activeScenario,
    activeList,
    availableLists: readableLists,
    wordListId,
    wordListType,
    cardFilter,
    focusFilter: trainingFocusFilter,
    allowPractice: !trainingTodaySetupEnabled,
    trainingSessionId,
    resolveScenarioModes: trainingScenarioCatalog.resolveModes,
  });
  const acceptedStatsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const acceptedStatsLastRunAtRef = useRef(0);
  useEffect(
    () => () => {
      if (acceptedStatsTimerRef.current) {
        clearTimeout(acceptedStatsTimerRef.current);
        acceptedStatsTimerRef.current = null;
      }
    },
    [loadStats],
  );
  // The detailed stats aggregate is the dominant DB cost of a Training answer,
  // so accepted answers refresh it on a trailing, rate-limited schedule.
  const refreshAfterAccepted = useCallback(
    async ({
      statsLabel,
      sessionComplete,
    }: {
      statsLabel: string;
      sessionComplete?: boolean;
    }) => {
      const run = () => {
        acceptedStatsTimerRef.current = null;
        acceptedStatsLastRunAtRef.current = Date.now();
        return loadStats(undefined, statsLabel);
      };
      if (sessionComplete) {
        if (acceptedStatsTimerRef.current) {
          clearTimeout(acceptedStatsTimerRef.current);
        }
        await run();
        return;
      }
      if (acceptedStatsTimerRef.current) return;
      const delay = Math.max(
        ACCEPTED_STATS_REFRESH_DELAY_MS,
        acceptedStatsLastRunAtRef.current +
          ACCEPTED_STATS_REFRESH_MIN_INTERVAL_MS -
          Date.now(),
      );
      acceptedStatsTimerRef.current = setTimeout(() => void run(), delay);
    },
    [loadStats],
  );
  const recordSessionCardAccepted = useCallback((cardKey: string) => {
    setSessionConsumedCardKeys((current) =>
      current.includes(cardKey) ? current : [...current, cardKey],
    );
    setSessionCompletedActions((current) => current + 1);
  }, []);
  const sessionScopeKey = [
    activeScenario,
    currentTrainingLanguage,
    enabledModesKey,
    cardFilter,
    trainingFocusFilterKey,
    wordListId ?? "",
    wordListType ?? "",
    String(sessionSize),
  ].join("|");
  const { allowance: dailyAllowance, exhausted: dailyLimitReached, refresh: refreshDailyAllowance } = useDailyExerciseAllowance(user.id);
  const nextSessionSize = dailyAllowance && typeof sessionSize === "number"
    ? Math.min(sessionSize, dailyAllowance.remaining) : sessionSize;
  const limitExerciseSpeculation = dailyAllowance != null || dailyLimitReached;
  const {
    loadingWord,
    actionLoading,
    loadError: trainingLoadError,
    acceptedTransitionLoadStalled,
    usableCandidatesExhausted,
    reportLoadError: setTrainingLoadError,
    reportCardLoadFailure,
    retryCardLoadFailure,
    retryAcceptedTransitionLoad,
    nextTransitionId,
    currentPresentationId,
    nextCardOverrideNotice,
    loadNextWord,
    beginSessionScopeChange: beginTrainingTurnScopeChange,
    replaceSessionScopeAndLoad,
    requestNextCardOverride,
    resetFocusQueue,
    resetQueueForFilter,
    preparePlatformProgressAction: prepareV2ProgressAction,
    acceptPlatformProgressAction: handleV2ProgressActionAccepted,
    queueProgressAction,
    reservedPresentation,
    preparedWordContext,
    acknowledgeReservedPresentation,
    queuedGradeError,
    recoveringQueuedGrade,
    retryPendingContextGrade,
  } = useTrainingTurnController({
    interfaceLanguage: onboardingLang,
    enableOneAhead: (activeExerciseFamily === "meaning" || activeExerciseFamily === "word-in-context") &&
      process.env.NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED === "true",
    limitSpeculation: limitExerciseSpeculation,
    wordInContext: activeExerciseFamily === "word-in-context",
    currentDisplayAcknowledged: Boolean(presentedCard?.userId === user.id && presentedCard.currentCard &&
      presentedCard.currentCard.sessionId === trainingSessionId &&
      presentedCard.entry.entryId === currentWord?.id && presentedCard.cardTypeId === currentMode),
    userId: user.id,
    currentWord,
    setCurrentWord,
    enabledModes,
    contentLanguageCode: currentTrainingLanguage,
    translationTargetLanguageCode: trainingTargets.primary,
    cardFilter,
    newReviewRatio,
    recoverLoadErrors: trainingTodaySetupEnabled,
    sessionPlannedTotal,
    sessionConsumedCardKeys,
    sessionCompletedActions,
    trainingSessionId,
    focusFilter: trainingFocusFilter,
    sessionScopeKey,
    selection: selectionPort,
    refreshAfterAccepted,
    onSessionCardAccepted: recordSessionCardAccepted,
  });
  const [presentationResetKey, setPresentationResetKey] = useState(0);
  const [languageSwitchPending, setLanguageSwitchPending] = useState(false);
  const navigationBlocked = actionLoading || platformProgressActionPending || games.pending || languageSwitchPending;
  const currentPresentationIdentity =
    currentWord && currentPresentationId
      ? `${currentPresentationId}:${currentWord.id}:${currentMode}`
      : null;
  const beginSessionScopeChange = useCallback(() => {
    releaseRunSelection();
    setSessionDisplayName(undefined);
    setSessionTrainingId(undefined);
    recoveryOperations.cancel("restore");
    resetPlatformProgressActionPending();
    trainingScenarioCatalog.invalidate();
    beginTrainingTurnScopeChange();
    if (user?.id) void clearTrainingSessionResume(user.id);
    setPresentationResetKey((key) => key + 1);
    replaceTrainingSessionId(null);
    setLatchedSessionPlan(null);
    setSessionPlannedTotal(null);
    setSessionConsumedCardKeys([]);
    setSessionCompletedActions(0);
  }, [
    recoveryOperations,
    releaseRunSelection,
    beginTrainingTurnScopeChange,
    resetPlatformProgressActionPending,
    replaceTrainingSessionId,
    trainingScenarioCatalog,
    user?.id,
  ]);

  useEffect(() => {
    if (
      !trainingLanguageManuallyChangedRef.current &&
      setupTrainingLanguage !== language
    ) {
      languageHydrationPendingRef.current = true;
      languageHydrationObservedNotReadyRef.current = false;
      setCurrentTrainingLanguage(language);
    }
  }, [setupTrainingLanguage, language]);

  useEffect(() => {
    if (!activeTrainingScope) return;
    // On a refresh, the server scope arrives before the persisted session
    // record has been validated. Let resume apply its exact scope first;
    // otherwise this hydration observer could clear the resumable session.
    if (trainingTodaySetupEnabled && !sessionResumeResolved) return;
    if (lastAppliedActiveTrainingScopeRef.current === activeTrainingScope)
      return;
    lastAppliedActiveTrainingScopeRef.current = activeTrainingScope;
    const current = localTrainingPreferencesRef.current;
    const nextModes = activeTrainingScope.modesEnabled as TrainingMode[];
    // Saved scope is a setup projection. Only explicit user commands replace
    // a latched run; authority/access changes follow their server checks.
    if (current.activeScenario !== activeTrainingScope.activeScenario) {
      setActiveScenario(activeTrainingScope.activeScenario, { persist: false });
    }
    if (current.cardFilter !== activeTrainingScope.cardFilter) {
      setCardFilterPreference(activeTrainingScope.cardFilter, {
        persist: false,
      });
    }
    if (current.enabledModes.join("|") !== nextModes.join("|")) {
      setEnabledModes(nextModes, { persist: false });
    }
    if (current.newReviewRatio !== activeTrainingScope.newReviewRatio) {
      setNewReviewRatio(activeTrainingScope.newReviewRatio, { persist: false });
    }
  }, [
    activeTrainingScope,
    beginSessionScopeChange,
    setActiveScenario,
    setCardFilterPreference,
    setEnabledModes,
    setNewReviewRatio,
    sessionResumeResolved,
    trainingTodaySetupEnabled,
  ]);

  useEffect(() => {
    if (!setupActiveList?.default_scenario_id) {
      appliedDefaultScenarioListRef.current = null;
      return;
    }
    if (activeTrainingScope?.hasSavedScope) return;
    if (appliedDefaultScenarioListRef.current === setupActiveList.id) return;
    appliedDefaultScenarioListRef.current = setupActiveList.id;
    if (setupActiveScenario !== setupActiveList.default_scenario_id) {
      setActiveScenario(setupActiveList.default_scenario_id, { persist: false });
      if (!trainingTodaySetupEnabled && initialLoadDone.current) {
        void replaceSessionScopeAndLoad({
          scope: { listId: setupWordListId, listType: setupWordListType },
          scenario: setupActiveList.default_scenario_id,
        });
      }
    }
  }, [
    setupActiveList?.default_scenario_id, setupActiveList?.id, setupActiveScenario,
    activeTrainingScope?.hasSavedScope, replaceSessionScopeAndLoad,
    setActiveScenario, trainingTodaySetupEnabled, setupWordListId, setupWordListType,
  ]);

  const applyTrainingLanguageChange = useCallback(
    (value: string) => {
      beginSessionScopeChange();
      languageHydrationPendingRef.current = true;
      languageHydrationObservedNotReadyRef.current = false;
      trainingLanguageManuallyChangedRef.current = true;
      setCurrentTrainingLanguage(value);
    },
    [beginSessionScopeChange],
  );

  const handleTrainingLanguageChange = useCallback((code: string) => {
    setDeferredReplayLanguage(null);
    setLanguage(code);
    setChosenTrainingLanguage({ owner: user.id, code });
    announceStarterLanguageSelection(user.id, code);
    applyTrainingLanguageChange(code);
  }, [applyTrainingLanguageChange, setLanguage, user.id]);

  useEffect(() => {
    const nextKey = `${currentTrainingLanguage}|${enabledModesKey}`;
    if (!sessionResumeResolved) return;
    if (lastReloadedLanguageModeScopeRef.current === nextKey) return;
    if (languageHydrationPendingRef.current) {
      if (!listHydrated) {
        languageHydrationObservedNotReadyRef.current = true;
        return;
      }
      if (!languageHydrationObservedNotReadyRef.current) return;
      languageHydrationPendingRef.current = false;
      languageHydrationObservedNotReadyRef.current = false;
    } else if (!listHydrated) {
      return;
    }
    if (trainingTodaySetupEnabled || !initialLoadDone.current) return;
    lastReloadedLanguageModeScopeRef.current = nextKey;
    void loadNextWord();
  }, [
    currentTrainingLanguage,
    enabledModesKey,
    listHydrated,
    loadNextWord,
    sessionResumeResolved,
    trainingTodaySetupEnabled,
  ]);

  useEffect(() => {
    onNavigationBlockedChange?.(navigationBlocked);
    return () => onNavigationBlockedChange?.(false);
  }, [navigationBlocked, onNavigationBlockedChange]);

  const setCardFilter = useCallback(
    (newFilter: CardFilter) => {
      if (newFilter === cardFilter) return;
      // Card-filter changes leave the current finite session. Clear its id
      // before the next selection so an old session cannot leak across the
      // replacement boundary.
      beginSessionScopeChange();
      setCardFilterPreference(newFilter, { persist: false });
      persistCurrentTrainingScope({ cardFilter: newFilter });
      resetQueueForFilter(newFilter);
      if (!trainingTodaySetupEnabled && initialLoadDone.current) {
        void loadNextWord({
          cardFilter: newFilter,
          trainingSessionId: null,
        });
      }
    },
    [
      beginSessionScopeChange,
      cardFilter,
      loadNextWord,
      persistCurrentTrainingScope,
      resetQueueForFilter,
      setCardFilterPreference,
      trainingTodaySetupEnabled,
    ],
  );

  const resetFocusQueueState = useCallback(() => {
    resetFocusQueue();
  }, [resetFocusQueue]);

  // Apply account mode before the first coloured interface frame.
  useLayoutEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const root = document.documentElement;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    root.dataset.accountThemeMode = themePreference;
    const apply = () => applyResolvedTheme(root, mediaQuery.matches);
    apply();
    mediaQuery.addEventListener("change", apply);
    return () => {
      mediaQuery.removeEventListener("change", apply);
      if (root.dataset.accountThemeMode === themePreference) {
        delete root.dataset.accountThemeMode;
        applyResolvedTheme(root, mediaQuery.matches);
      }
    };
  }, [themePreference]);

  const handleTrainWord = useCallback(
    async (wordId: string) => {
      if (!user?.id || dailyLimitReached) return false;
      requestNextCardOverride(wordId);
      void loadNextWord({
        excludeWordIds: [currentWord?.id].filter((x): x is string =>
          Boolean(x),
        ),
      });
      return true;
    },
    [currentWord?.id, dailyLimitReached, loadNextWord, requestNextCardOverride, user?.id],
  );

  useEffect(() => {
    const awaitingDefaultScenario = Boolean(
      activeList?.default_scenario_id &&
      !activeTrainingScope?.hasSavedScope &&
      activeScenario !== activeList.default_scenario_id,
    );
    if (
      !user?.id ||
      !listHydrated ||
      awaitingDefaultScenario ||
      !sessionResumeResolved
    ) {
      return;
    }
    // The pilot builds a finite, owned session on Start. Selecting an ordinary
    // card here makes setup wait for work that is discarded by that session.
    // An owned resume selects its member in the resume effect below.
    if (trainingTodaySetupEnabled) return;
    // Prevent double-loading due to loadNextWord changing when queueTurn changes
    if (initialLoadDone.current) {
      return;
    }
    initialLoadDone.current = true;
    if (wordId) {
      requestNextCardOverride(wordId, false);
    }
    loadNextWord({ transitionId: initialTransitionId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeList?.default_scenario_id,
    activeScenario,
    activeTrainingScope?.hasSavedScope,
    user?.id,
    listHydrated,
    initialTransitionId,
    sessionResumeResolved,
    trainingTodaySetupEnabled,
    wordId,
  ]);

  useEffect(() => {
    if (
      !user?.id ||
      !listHydrated ||
      !sessionResumeResolved ||
      !initialLoadDone.current ||
      trainingTodaySetupEnabled
    ) {
      return;
    }
    if (lastAppliedTrainingFocusFilterKey.current === trainingFocusFilterKey) {
      return;
    }
    lastAppliedTrainingFocusFilterKey.current = trainingFocusFilterKey;
    // A focus-filter change is a scope replacement. Explicitly clear the
    // previous finite-session id so the selection port cannot reuse it from
    // the render that initiated the change.
    beginSessionScopeChange();
    void loadNextWord({
      focusFilter: trainingFocusFilter,
      trainingSessionId: null,
    });
  }, [
    beginSessionScopeChange,
    listHydrated,
    loadNextWord,
    sessionResumeResolved,
    trainingFocusFilter,
    trainingFocusFilterKey,
    trainingTodaySetupEnabled,
    user?.id,
  ]);

  const handleShowDetails = useCallback(
    (entry: DictionaryEntry) => {
      setDetailInitialGroup(null);
      setDetailSelection({
        entryId: entry.id,
        headword: entry.headword,
        contentLanguageCode: entry.language_code ?? currentTrainingLanguage,
      });
      setDetailsOpen(true);
    },
    [currentTrainingLanguage],
  );

  const presentedTrainingCardRef = React.useRef<import("./v2/useCurrentTrainingCard").PresentedTrainingCard | null>(null);
  const lastPresentedEntry = useRef<{ userId: string; sessionId: string; entryId: string } | null>(null);
  const handleCurrentCardContextChange = useCallback((value: import("./v2/useCurrentTrainingCard").PresentedTrainingCard | null) => {
    // A reserved successor is visible but cannot grant details or action access.
    presentedTrainingCardRef.current = value?.pendingMeaning ? null : value;
    if (value?.sessionId && !value.pendingMeaning) lastPresentedEntry.current = {userId:value.userId, sessionId:value.sessionId, entryId:value.entry.entryId};
    setPresentedCard(value);
  }, []);

  // Show details for the current training word
  const handleShowCurrentWordDetails = useCallback(
    (details?: {
      group: PlatformHeadwordGroupV2;
      entry: { entryId: string };
      currentCard?: import("@/lib/platform/trainingCurrentCardClient").CurrentTrainingCardContext;
      referenceTarget?: LibraryReferenceTarget;
    }) => {
      const presented = presentedTrainingCardRef.current;
      const activeSessionId = activeExerciseFamily === "idiom" ? idiomSession?.sessionId : activeExerciseFamily === "sentence" ? sentenceSession?.sessionId : trainingSessionId;
      if (!details && presented && presented.userId === user?.id && presented.currentCard && presented.currentCard.sessionId === activeSessionId && visibleDestination === "training" && (activeExerciseFamily !== "meaning" || presented.entry.entryId === currentWord?.id)) {
        details = presented;
      }
      const entryId = details?.entry?.entryId ?? currentWord?.id;
      const headword = details?.group?.header.text ?? currentWord?.headword;
      if (!entryId || !headword) return;
      setDetailInitialGroup(details?.group ?? null);
      setDetailSelection({
        entryId,
        headword,
        ...(details?.currentCard ? { currentCard: details.currentCard } : {}),
        ...(details?.referenceTarget ? { referenceTarget: details.referenceTarget } : {}),
        trainingGuard: {entryId, headwordGroupId: details?.group?.headwordGroupId ?? null},
        contentLanguageCode:
          details?.group?.dictionary.sourceLanguageCode ??
          currentWord?.language_code ??
          currentTrainingLanguage,
      });
      setDetailsOpen(true);
    },
    [currentTrainingLanguage, currentWord, activeExerciseFamily, idiomSession?.sessionId, sentenceSession?.sessionId, trainingSessionId, user?.id, visibleDestination],
  );

  const openSearch = useCallback(() => {
    if (!navigationBlocked) {
      onRequestDestination("library");
    }
  }, [navigationBlocked, onRequestDestination]);

  // Cards own reveal and grading. These shortcuts act on the training surface.
  useEffect(() => {
    if (gamesActive || destination !== "training" || navigationBlocked || navigationGuardBlocked || assistantOpen || detailsOpen || showHotkeys) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (ignoreTrainingKey(event)) return;
      const key = readTrainingKey(event);
      if (!key) return;
      if (key === "Enter" && event.target instanceof Element && event.target.closest(trainingNativeActivationSelector)) return;
      const shortcut = key === overviewKey ? openHotkeys
        : key === badgesKey ? () => setShowShortcutBadges(show => !show)
        : shortcutBindings.search.includes(key) ? openSearch
        : shortcutBindings.details.includes(key) ? () => handleShowCurrentWordDetails()
        : undefined;
      if (!shortcut) return;
      if (usesNativeSpaceActivation(event) &&
          !(event.target instanceof Element && event.target.closest(trainingShortcutCardSelector))) return;
      event.preventDefault();
      if (!event.repeat) shortcut();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [gamesActive, assistantOpen, destination, detailsOpen, handleShowCurrentWordDetails, navigationBlocked, navigationGuardBlocked, openHotkeys, openSearch, shortcutBindings, showHotkeys]);

  useEffect(() => {
    if (!settingsActive) setOnboardingSection(undefined);
  }, [settingsActive]);

  const openAppSettings = useCallback(() => {
    if (!navigationBlocked) {
      onRequestDestination("settings");
    }
  }, [navigationBlocked, onRequestDestination]);

  const cycleThemePreference = useCallback(() => {
    const next =
      themePreference === "light"
        ? "dark"
        : themePreference === "dark"
          ? "system"
          : "light";
    setTheme(next);
  }, [setTheme, themePreference]);

  const handleFooterListChange = useCallback(
    async (value: string) => {
      const list = resolveListValue(value);
      if (!list) return;
      const nextScenario = list?.default_scenario_id ?? activeScenario;
      beginSessionScopeChange();
      const scope = await persistListChange(list, {
        activeScenario: nextScenario,
      });
      if (!scope) return;
      setActiveScenario(nextScenario, { persist: false });
      void loadStats(scope);
      void replaceSessionScopeAndLoad({ scope, scenario: nextScenario });
    },
    [
      activeScenario,
      beginSessionScopeChange,
      replaceSessionScopeAndLoad,
      loadStats,
      persistListChange,
      resolveListValue,
      setActiveScenario,
    ],
  );

  const handleListsUpdated = useCallback(async () => {
    // Membership changes leave the saved recipe unchanged, but invalidate its counts.
    invalidateTrainingAvailability(user.id);
    const previousListKey = wordListId
      ? `${wordListType ?? "curated"}:${wordListId}`
      : null;
    const reloadForList = (
      list: WordListSummary,
      refreshedScope: ActiveTrainingScope,
    ) => {
      // This exact snapshot belongs to the refresh transaction. The list's
      // default scenario below is authoritative for the replacement request,
      // so the hydration effect must not replay the intermediate snapshot.
      lastAppliedActiveTrainingScopeRef.current = refreshedScope;
      if (runSelection || previousListKey === `${list.type}:${list.id}`) {
        // Editing collections must not end the running Training session.
        void loadStats(runSelection ? { listId: runSelection.listId, listType: runSelection.listType } : { listId: list.id, listType: list.type });
        return;
      }
      beginSessionScopeChange();
      const nextScenario = list.default_scenario_id ?? activeScenario;
      setActiveScenario(nextScenario, { persist: false });
      persistCurrentTrainingScope({
        listId: list.id,
        listType: list.type,
        activeScenario: nextScenario,
      });
      void loadStats({ listId: list.id, listType: list.type });
      void replaceSessionScopeAndLoad({
        scope: { listId: list.id, listType: list.type },
        scenario: nextScenario,
      });
    };

    await refreshListsAfterUpdate({
      onResolvedActiveList: reloadForList,
      onPrimaryFallback: reloadForList,
    });
  }, [
    user.id,
    runSelection,
    activeScenario,
    beginSessionScopeChange,
    loadStats,
    replaceSessionScopeAndLoad,
    persistCurrentTrainingScope,
    refreshListsAfterUpdate,
    setActiveScenario,
    wordListId,
    wordListType,
  ]);

  const handleScenarioChange = useCallback(
    (newScenario: string) => {
      trainingDebug.log("[Settings] Changing scenario to:", newScenario);
      beginSessionScopeChange();
      setActiveScenario(newScenario, { persist: false });
      persistCurrentTrainingScope({ activeScenario: newScenario });
      void replaceSessionScopeAndLoad({
        scope: { listId: wordListId, listType: wordListType },
        scenario: newScenario,
      });
    },
    [
      beginSessionScopeChange,
      setActiveScenario,
      persistCurrentTrainingScope,
      replaceSessionScopeAndLoad,
      wordListId,
      wordListType,
    ],
  );

  const handleCardFilterChange = useCallback(
    (newFilter: CardFilter) => {
      setCardFilter(newFilter);
    },
    [setCardFilter],
  );

  const handleNewReviewRatioChange = useCallback(
    (newRatio: number) => {
      setNewReviewRatio(newRatio, { persist: false });
      persistCurrentTrainingScope({ newReviewRatio: newRatio });
    },
    [persistCurrentTrainingScope, setNewReviewRatio],
  );

  const applyPilotPreferences = useCallback(
    (draft: TrainingSetupDraft) => {
      setActiveScenario(draft.family === "meaning" ? draft.scenarioId : "understanding", { persist: false });
      // The latched run owns the forced reverse direction of a translation.
      if (draft.family !== "word-in-context") setEnabledModes(draft.modes, { persist: false });
      setCardFilterPreference(draft.cardFilter, { persist: false });
      setNewReviewRatio(draft.newReviewRatio, { persist: false });
      setSessionSize(draft.sessionSize ?? DEFAULT_SESSION_SIZE);
    },
    [
      setActiveScenario,
      setCardFilterPreference,
      setEnabledModes,
      setNewReviewRatio,
      setSessionSize,
    ],
  );
  const emptyWordPlan = useRef(false);
  const [startError, setStartError] = useState<string | null>(null);
  const commitPilotSessionDraft = useCommitTrainingPilotDraft({
    initialWordModes: activeTrainingScope?.languageCode === catalogLanguage && !activeTrainingScope.hasSavedScope
      ? setupEnabledModes : undefined,
    userId: user?.id,
    languageCode: catalogLanguage,
    resolveList: resolveListValue,
    ensureFreshCatalogForStart,
    dailyLimitReached,
    applyListLocally: applyListLocal,
    applyPreferences: applyPilotPreferences,
    applyFocusFilter: setTrainingFocusFilter,
    onStarting:()=>{setStartError(null);recoveryOperations.cancel("restore");},
    onEmptyPlan: (draft,options) => {
      refreshDailyAllowance();
      emptyWordPlan.current = true;
      // No new run was claimed. Keep the old card, counters and resume record.
      if (!options?.trainingId) {
        setStartError("training_no_matching_cards");
        return;
      }
      setEmptyTraining({draftKey:JSON.stringify([catalogLanguage,canonicalEmptyTrainingDraft(draft)]),trainingId:options.trainingId,canReviewAhead:draft.cardFilter==="review"&&!options.reviewTiming,message:options.reviewTiming?localizedField("trainingScreen", "noMatchingReviews")[onboardingLang]:draft.cardFilter==="review"?localizedField("trainingScreen", "noDueReviews")[onboardingLang]:localizedField("trainingScreen", "noMatchingCards")[onboardingLang]});
    },
    onPlanReady: (plan) => {
      setSessionConsumedCardKeys([]);
      setSessionCompletedActions(0);
      setSessionPlannedTotal(plan.requestedTotal ?? plan.plannedTotal);
    },
    resetQueue: resetFocusQueueState,
    loadStats: (scope) => void loadStats(scope),
    loadWord: loadNextWord,
    startIdiomSession: startPlatformV2IdiomTrainingSession,
    startTranslationSession: startPlatformV2TranslationTrainingSession,
    reportError: setStartError,
    reportCardError: setTrainingLoadError,
    onSessionReady: (session, context) => {
      setCandidate(undefined);
      setClosedPreview(null);
      setTrainingLoadError(null);
      if (context.languageCode !== currentTrainingLanguage) {
        trainingLanguageManuallyChangedRef.current = true;
        setCurrentTrainingLanguage(context.languageCode);
        setChosenTrainingLanguage({owner:user.id, code:context.languageCode});
        announceStarterLanguageSelection(user.id, context.languageCode);
      }
      words.onStart(session.sessionId, context.resumeTopicFromSessionId);
      recoveryOperations.cancel("restore");
      setSessionResumeScopeResolved(true);setSessionResumeResolved(true);
      latchRunSelection({
        sessionId: session.sessionId, family: context.draft.family ?? "meaning",
        languageCode: context.languageCode,
        scenarioId: (context.draft.family ?? "meaning") === "meaning" ? context.draft.scenarioId : "understanding",
        modes: context.draft.modes, cardFilter: context.draft.cardFilter,
        newReviewRatio: context.draft.newReviewRatio, listId: context.scope.listId,
        listType: context.scope.listType ?? null,
        listLabel: resolveListValue(context.draft.listValue)?.name,
        focusFilter: context.focusFilter,
        sessionSize: context.draft.sessionSize ?? DEFAULT_SESSION_SIZE,
      });
      setEmptyTraining(undefined);
      completionDraftRef.current = structuredClone(context.draft);
      setSessionDisplayName(context.sessionName?.trim() || undefined);
      setSessionTrainingId(context.trainingId);
      setSessionReplacementWarning(false);
      setSessionConsumedCardKeys([]);
      setSessionCompletedActions(0);
      const family=context.draft.family??"meaning";
      const specialized=family==="idiom"||family==="sentence";
      setActiveExerciseFamily(family);
      setIdiomSession(family==="idiom"?session as PlatformIdiomExerciseSessionV2:null);
      setSentenceSession(family==="sentence"?session as PlatformTranslationExerciseSessionV2:null);
      setCurrentWord(null);
      replaceTrainingSessionId(specialized?null:session.sessionId);
      setLatchedSessionPlan(specialized?null:session as TrainingSession);
      lastAppliedTrainingFocusFilterKey.current=trainingFilterKey(context.focusFilter);
      void writeTrainingSessionResume({
        ...(family!=="meaning"?{family}:{}),sessionId:session.sessionId,sessionName:context.sessionName,trainingId:context.trainingId,
        userId:user.id,languageCode:context.languageCode,listId:context.scope.listId,listType:context.scope.listType,
        scenarioId:family==="idiom"?"idiom":family==="sentence"?"sentences":context.draft.scenarioId,
        modes:context.draft.modes,cardFilter:context.draft.cardFilter,newReviewRatio:context.draft.newReviewRatio,
        focusFilter:context.focusFilter,sessionSize:context.draft.sessionSize??DEFAULT_SESSION_SIZE,
      });
    },
  });

  const handleSignOut = async () => {
    // End this learner session only: the same identity can have an independent
    // operator session. A normal logout must not revoke other sessions.
    const clearStaleSession = captureLearnerSessionCleanup(user.id);
    const { error: localError } = await supabase.auth.signOut({
      scope: "local",
    });
    if (localError) {
      const code = (localError as unknown as { code?: string }).code;
      if (code !== "session_not_found") {
        console.warn("[Auth] signOut(local) failed:", localError);
      }
    }

    if (typeof window !== "undefined") {
      clearStaleSession();

      // Rotate a retired trial before returning to anonymous browsing.
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch("/api/guest/session/restart", {
          method: "POST", headers: { "X-Guest-Action": "sign-out" },
          cache: "no-store", keepalive: true, signal: AbortSignal.timeout(2000),
        }).catch(() => undefined);
        if (response && response.status < 500) break;
      }
      // Kick the app to a clean state after logout.
      window.location.assign("/");
    }
  };

  const pilotSourceOptions = (trainingFilterSources && trainingFilterSources.owner === user?.id
    ? trainingFilterSources.sources : []).map(trainingSourceOption);
  const dictionaryOptions = dictionaryCatalog.key === `${user?.id}:${catalogLanguage}`
    ? dictionaryCatalog.sources.map((source) => ({
      value: source.id,
      label: source.kind === "user" ? localizedField("sourcePicker", "myMeanings")[onboardingLang] : source.name,
    }))
    : [];
  const dictionariesLoading = dictionaryCatalog.key !== `${user?.id}:${catalogLanguage}` ||
    dictionaryCatalog.status === "pending";
  const trainingSetupPrerequisites = trainingLanguagesCatalogError||listCatalogStatus==='error'
    ? 'error' : !trainingLanguagesResolved||!listHydrated||hydratedLanguage!==catalogLanguage||listCatalogStatus==='loading'
      ? 'pending' : 'ready';
  const trainingStatsStatus =
    statsReadiness.key === currentStatsScopeKey
      ? statsReadiness.status
      : "pending";
  const pilotAwaitingStart =
    trainingTodaySetupEnabled &&
    !trainingSessionId &&
    !idiomSession &&
    !sentenceSession &&
    !trainingLoadError;
  const cardPreparationStatus = !sessionResumeScopeResolved || pilotAwaitingStart
    ? "idle"
    : (activeExerciseFamily === "idiom" && idiomSession) || (activeExerciseFamily === "sentence" && sentenceSession)
      ? "ready"
      : !sessionResumeResolved || loadingWord
        ? "pending"
        : trainingLoadError
          ? "error"
          : currentWord
            ? "ready"
            : "empty";
  const sessionResumeStatus = sessionResumeScopeResolved
    ? "ready"
    : sessionResumeError
      ? "error"
      : "pending";
  const trainingPilot = useTrainingPilotController({
    enabled: trainingTodaySetupEnabled,
    presentationActive: visibleDestination === "training",
    translationTargetLanguageCode: setupTarget,
    interfaceLanguage: onboardingLang,
    setupPrerequisites: trainingSetupPrerequisites,
    activeScenario: setupActiveScenario,
    enabledModes: setupEnabledModes,
    cardFilter: setupCardFilter,
    activeListValue: setupActiveListValue,
    newReviewRatio: setupNewReviewRatio,
    sessionSize: setupSessionSize,
    focusFilter: setupFocusFilter,
    listOptions,
    dictionaryOptions,
    sourceOptions: pilotSourceOptions,
    initialTransitionId,
    loadTrainingScenarios: trainingScenarioCatalog.fetch,
    onCommitDraft: commitPilotSessionDraft,
    onRetry: async () => {
      if (
        trainingTodaySetupEnabled &&
        (!sessionResumeResolved ||
          sessionResumeError ||
          trainingLanguagesCatalogError ||
          listCatalogStatus === "error")
      ) {
        setHomeStartupSettled(false);
        setSessionResumeScopeResolved(false);
        setSessionResumeResolved(false);
        if (accountMaterial?.status === "error") accountMaterial.reload();
        setTrainingLoadError(null);
        setSessionResumeError(false);
        setSessionResumeRecord(undefined);
        setTrainingLanguagesResolved(false);
        setTrainingLanguagesCatalogError(false);
        setTrainingLanguagesRetryGeneration((generation) => generation + 1);
        void refreshListsAfterUpdate();
        return;
      }
      const recovery = await retryCardLoadFailure();
      if (recovery === "skipped") await loadNextWord();
    },
  });
  const {
    continueSession,
    resumeSession,
    resumeAfterValidation,
    returnToToday,
    startSession,
    setExerciseFamilyForResume,
  } = trainingPilot;

  const openMaterialSetup = (selection: Pick<TrainingMaterialIntent, "languageCode" | "material">) => {
    // Recover the existing run for Continue, but let the explicit setup choice own the screen.
    materialSetupRequested.current = true;
    returnToToday();
    setSavedTrainingEditIntent(null);
    setMaterialSetupIntent({ key: Date.now(), userId: user.id, ...selection });
    onRequestDestination("training");
  };
  const presentRecoveredSession = useCallback(() => {
    if (!materialSetupRequested.current) resumeSession();
  }, [resumeSession]);

  useEffect(() => {
    if (
      !user?.id ||
      !sessionResumeScopeResolved ||
      !trainingLanguagesResolved ||
      !listHydrated ||
      hydratedLanguage !== currentTrainingLanguage ||
      listCatalogStatus !== "ready" ||
      (listOptions.length > 0 && !wordListId) ||
      statsRequestedKeyRef.current === currentStatsScopeKey ||
      (trainingTodaySetupEnabled &&
        (trainingPilot.surface !== "session" || cardPreparationStatus !== "ready"))
    ) {
      return;
    }
    void loadStats(
      undefined,
      statsInitialFetchPendingRef.current ? "INITIAL LOAD" : "SCOPE CHANGE",
    );
  }, [
    cardPreparationStatus,
    currentStatsScopeKey,
    currentTrainingLanguage,
    hydratedLanguage,
    listHydrated,
    listCatalogStatus,
    listOptions.length,
    loadStats,
    sessionResumeScopeResolved,
    trainingLanguagesResolved,
    trainingPilot.surface,
    trainingTodaySetupEnabled,
    user?.id,
    wordListId,
  ]);

  useEffect(() => {
    if (
      !trainingTodaySetupEnabled ||
      !user?.id ||
      sessionResumeResolved ||
      sessionResumeRecord !== undefined
    ) {
      return;
    }
    // Re-arm only in the new read. A previous render's passive preflight can
    // still run while the retry event's state updates are queued.
    sessionResumeAttemptedRef.current = false;
    let cancelled = false;
    const resumeOperation = recoveryOperations.capture("restore");
    void readTrainingSessionResume(user.id).then(async (saved) => {
      // Switching alone never ends the server run. Only a new Start supersedes it.
      const record = saved && canRestoreTraining(saved, initialPreferences.languageCode) ? saved : null;
      if (cancelled || !resumeOperation.isCurrent()) return;
      // A new window gets the existing Continue button, never automatic play.
      // A failed optional preview must not prevent starting a different run.
      const preview = saved ? null : await previewClosedTraining(user.id, resumeOperation).catch(() => null);
      if (
        cancelled ||
        !componentMountedRef.current ||
        !resumeOperation.isCurrent()
      ) {
        return;
      }
      setClosedPreview(preview && canRestoreTraining(preview.record, initialPreferences.languageCode) ? preview : null);
      setSessionResumeRecord(record);
      setSessionDisplayName(record?.sessionName);
      setSessionTrainingId(record?.trainingId);
    });
    return () => {
      cancelled = true;
    };
  }, [
    recoveryOperations,
    initialPreferences.languageCode,
    sessionResumeRecord,
    sessionResumeResolved,
    trainingTodaySetupEnabled,
    user?.id,
  ]);

  useEffect(() => {
    if (
      !trainingTodaySetupEnabled ||
      !user?.id ||
      sessionResumeResolved ||
      sessionResumeRecord === undefined ||
      sessionResumeAttemptedRef.current
    ) {
      return;
    }
    const preflight = decideResumePreflight(sessionResumeRecord, {
      languagesResolved: trainingLanguagesResolved,
      catalogError: trainingLanguagesCatalogError,
      permittedCodes: trainingLanguageCodes,
      currentLanguage: currentTrainingLanguage,
      listHydrated,
      hydratedLanguage,
      listCatalogStatus,
      availableLists: readableLists,
    });
    // An ordinary first visit has no resumable session. Resolve immediately
    // instead of waiting for optional list hydration.
    if (preflight.kind === "no-record") {
      setSessionResumeScopeResolved(true);
      setSessionResumeResolved(true);
      return;
    }
    if (preflight.kind === "wait" && preflight.reason === "language-catalog") return;
    if (preflight.kind === "retryable-error" && preflight.reason === "language-catalog") {
      sessionResumeAttemptedRef.current = true;
      setSessionResumeError(true);
      setTrainingLoadError("training_resume_failed");
      return;
    }
    const record = sessionResumeRecord;
    // The decision is pure and intentionally doesn't carry records through its
    // return type; retain this local guard for TypeScript without shifting any
    // side effects.
    if (!record) return;
    completionDraftRef.current = null;
    setSessionDisplayName(record.sessionName);
    setSessionTrainingId(record.trainingId);
    if (preflight.kind === "discard" && preflight.reason === "language") {
      sessionResumeAttemptedRef.current = true;
      const resumeOperation = recoveryOperations.capture("restore");
      void clearTrainingSessionResume(user.id).then(() => {
        if (
          componentMountedRef.current &&
          resumeOperation.isCurrent()
        ) {
          setSessionResumeScopeResolved(true);
          setSessionResumeResolved(true);
        }
      });
      return;
    }
    if (preflight.kind === "switch-language") {
      // Rehydrate the list catalogue in the saved language before deciding
      // whether that saved list is still permitted. Keep the record intact
      // across this internal language transition.
      trainingLanguageManuallyChangedRef.current = true;
      languageHydrationPendingRef.current = true;
      languageHydrationObservedNotReadyRef.current = false;
      setCurrentTrainingLanguage(preflight.language);
      return;
    }
    if (preflight.kind === "wait" && preflight.reason === "list-catalog") return;
    if (preflight.kind === "retryable-error" && preflight.reason === "list-catalog") {
      sessionResumeAttemptedRef.current = true;
      setSessionResumeError(true);
      setTrainingLoadError("training_resume_failed");
      return;
    }
    // A saved session must still validate its list against the hydrated
    // catalogue before it can be resumed.
    sessionResumeAttemptedRef.current = true;
    const resumeOperation = recoveryOperations.capture("restore");
    const resolveResume = async () => {
      languageHydrationPendingRef.current = false;
      languageHydrationObservedNotReadyRef.current = false;
      if (preflight.kind === "discard" && preflight.reason === "list") {
        await clearTrainingSessionResume(user.id);
        if (componentMountedRef.current) {
          setSessionResumeScopeResolved(true);
          setSessionResumeResolved(true);
        }
        return;
      }

      let restored:Awaited<ReturnType<typeof recoverTrainingRun>>;
      try{restored=await recoverTrainingRun(user.id,record,resumeOperation);}
      catch{
        if(componentMountedRef.current&&resumeOperation.isCurrent()){setSessionResumeError(true);setTrainingLoadError("training_resume_failed");}
        return;
      }
      if(restored.kind==="cancelled")return;
      // A newer window can replace the run during the snapshot read. A
      // suspended page can also lose its lease before authority events mount.
      if (restored.kind === "resumable") {
        const owner = await readTrainingSessionResume(user.id);
        if (!componentMountedRef.current || !resumeOperation.isCurrent()) return;
        if (owner?.sessionId !== record.sessionId || restored.snapshot.sessionId !== record.sessionId) {
          setSessionResumeScopeResolved(true);
          setSessionResumeResolved(true);
          return;
        }
      }
      // Resume owns its run modes. The deferred setup still needs the
      // language-specific word directions when this run is translation.
      const setupModes = record.family === "word-in-context"
        ? activeTrainingScope?.modesEnabled as TrainingMode[] | undefined
        : record.modes;
      if(restored.kind!=="resumable"){
        await clearTrainingSessionResume(user.id);
        if(!componentMountedRef.current||!resumeOperation.isCurrent())return;
        if(restored.kind==="superseded"){
          const savedList=record.listId?readableLists.find(list=>list.id===record.listId&&list.type===record.listType):null;
          if(savedList)applyListLocal(savedList);
          if(activeTrainingScope)lastAppliedActiveTrainingScopeRef.current=activeTrainingScope;
          setActiveScenario(record.family==="idiom"||record.family==="sentence"?"understanding":record.scenarioId,{persist:false});
          if (setupModes) setEnabledModes(setupModes, { persist: false });
          setCardFilterPreference(record.cardFilter,{persist:false});
          setNewReviewRatio(record.newReviewRatio,{persist:false});setSessionSize(record.sessionSize);setTrainingFocusFilter(record.focusFilter);
          setIdiomSession(null);setSentenceSession(null);setActiveExerciseFamily("meaning");setExerciseFamilyForResume("meaning");
          setCurrentWord(null);replaceTrainingSessionId(null);setLatchedSessionPlan(null);setSessionPlannedTotal(null);setSessionConsumedCardKeys([]);setSessionCompletedActions(0);
          setSessionReplacementWarning(true);
        }
        setSessionResumeScopeResolved(true);setSessionResumeResolved(true);return;
      }
      const snapshot=restored.snapshot;
      const activeList = record.listId
        ? readableLists.find(
            (list) => list.id === record.listId && list.type === record.listType,
          )
        : null;
      latchRunSelection({ ...record, sessionId: snapshot.sessionId,
        family: restored.family, scenarioId:restored.family==="idiom"||restored.family==="sentence"?"understanding":record.scenarioId, listId: record.listId ?? null,
        listType: record.listType ?? null, listLabel: activeList?.name });
      if (activeList) applyListLocal(activeList);
      // Scope hydration was intentionally deferred while resume was pending.
      // Mark the observed server scope as handled before applying the persisted
      // session context so it cannot trigger a second scope reset afterward.
      if (activeTrainingScope) {
        lastAppliedActiveTrainingScopeRef.current = activeTrainingScope;
      }
      setActiveScenario(restored.family==="idiom"||restored.family==="sentence"?"understanding":record.scenarioId, { persist: false });
      if (setupModes) setEnabledModes(setupModes, { persist: false });
      setCardFilterPreference(record.cardFilter, { persist: false });
      setNewReviewRatio(record.newReviewRatio, { persist: false });
      setSessionSize(record.sessionSize);
      setTrainingFocusFilter(record.focusFilter);
      setActiveExerciseFamily(restored.family);setExerciseFamilyForResume(restored.family);
      setSessionPlannedTotal(snapshot.requestedTotal ?? snapshot.plannedTotal);
      setSessionCompletedActions(snapshot.completedActions??snapshot.members.filter(member=>member.consumedAt).length);
      if(restored.family==="idiom"||restored.family==="sentence"){
        setIdiomSession(restored.family==="idiom"?restored.snapshot:null);
        setSentenceSession(restored.family==="sentence"?restored.snapshot:null);
        replaceTrainingSessionId(null);setLatchedSessionPlan(null);setSessionConsumedCardKeys([]);
        lastAppliedTrainingFocusFilterKey.current=trainingFilterKey(record.focusFilter);
        setSessionResumeScopeResolved(true);
        setSessionResumeResolved(true);
        presentRecoveredSession();
        return;
      }
      const ordinarySnapshot=restored.snapshot;
      replaceTrainingSessionId(ordinarySnapshot.sessionId);
      reconciledSessionPlanRef.current={sessionId:ordinarySnapshot.sessionId,revision:ordinarySnapshot.planRevision??0};
      setLatchedSessionPlan(ordinarySnapshot);
      setSessionConsumedCardKeys(ordinarySnapshot.members.filter(member=>member.consumedAt).map(member=>`${member.entryId}:${member.cardTypeId}`));
      // These refs are initialized from the pre-hydration preferences. Align
      // them with the resumed context so hydration does not trigger a second,
      // unscoped load beside the session-bound request below.
      lastReloadedLanguageModeScopeRef.current =
        `${record.languageCode}|${record.modes.join("|")}`;
      lastAppliedTrainingFocusFilterKey.current = trainingFilterKey(
        record.focusFilter,
      );
      setSessionResumeScopeResolved(true);

      // Claim the initial-load slot before requesting the resumed member so
      // the ordinary loader cannot race and create a different selection.
      initialLoadDone.current = true;
      const result = await loadNextWord({
        scope: { listId: record.listId, listType: record.listType },
        queueTurn: "new",
        scenario: record.scenarioId,
        cardFilter: record.cardFilter,
        focusFilter: record.focusFilter,
        trainingSessionId: snapshot.sessionId,
      });
      if (
        !componentMountedRef.current ||
        !resumeOperation.isCurrent()
      ) {
        return;
      }
      if (result === "loaded") {
        setSessionResumeResolved(true);
        presentRecoveredSession();
      } else if (
        result === "error" ||
        result === "statement-timeout" ||
        result === "network-error" ||
        result === "selection-error" ||
        result === "card-lookup-error" ||
        result === "request-cancelled" ||
        result === "skipped"
      ) {
        setSessionResumeError(true);
        setTrainingLoadError("training_resume_failed");
      } else {
        await clearTrainingSessionResume(user.id);
        if(!resumeOperation.isCurrent())return;
        setSessionResumeScopeResolved(true);
        setSessionResumeResolved(true);
      }
    };

    void resolveResume();
  }, [
    recoveryOperations,
    latchRunSelection,
    activeTrainingScope,
    applyListLocal,
    readableLists,
    componentMountedRef,
    currentTrainingLanguage,
    hydratedLanguage,
    listHydrated,
    listCatalogStatus,
    loadNextWord,
    sessionResumeRecord,
    sessionResumeResolved,
    setActiveScenario,
    setCardFilterPreference,
    setEnabledModes,
    setNewReviewRatio,
    setExerciseFamilyForResume,
    setTrainingLoadError,
    setTrainingFocusFilter,
    presentRecoveredSession,
    replaceTrainingSessionId,
    sessionResumeError,
    trainingLanguagesCatalogError,
    trainingLanguagesRetryGeneration,
    trainingTodaySetupEnabled,
    trainingLanguageCodes,
    trainingLanguagesResolved,
    user?.id,
  ]);
  const previousTrainingSurfaceRef = useRef(trainingPilot.surface);
  const previousTrainingSessionGenerationRef = useRef(
    trainingPilot.sessionGeneration,
  );
  useEffect(() => {
    const enteredSession =
      previousTrainingSurfaceRef.current !== "session" &&
      trainingPilot.surface === "session";
    const restartedSession =
      trainingPilot.surface === "session" &&
      previousTrainingSessionGenerationRef.current !==
        trainingPilot.sessionGeneration;

    previousTrainingSurfaceRef.current = trainingPilot.surface;
    previousTrainingSessionGenerationRef.current =
      trainingPilot.sessionGeneration;

    // TrainingScreen owns queue reset at explicit session boundaries. The
    // presentation hook only derives progress and must never clear accepted
    // cards when late hydration changes its scope key. Do not cancel a card
    // load from this render-only lifecycle observation.
    if (enteredSession || restartedSession) {
      setPresentationResetKey((key) => key + 1);
    }
  }, [
    trainingPilot.sessionGeneration,
    trainingPilot.surface,
  ]);
  const handleTrainingSessionSuperseded = useCallback(
    (expected?:TrainingRunSelection) => {
      if(expected&&!ownsRunSelection(expected))return;
      releaseRunSelection();
      setIdiomSession(null);setSentenceSession(null);setActiveExerciseFamily("meaning");setExerciseFamilyForResume("meaning");
      recoveryOperations.cancel("restore");
      if (user?.id) void clearTrainingSessionResume(user.id);
      resetFocusQueueState();
      setCurrentWord(null);
      replaceTrainingSessionId(null);
      setLatchedSessionPlan(null);
      setSessionPlannedTotal(null);
      setSessionConsumedCardKeys([]);
      setSessionCompletedActions(0);
      resetPlatformProgressActionPending();
      setSessionReplacementWarning(true);
      returnToToday();
    },
    [
      recoveryOperations,
      ownsRunSelection,
      releaseRunSelection,
      setExerciseFamilyForResume,
      resetFocusQueueState,
      resetPlatformProgressActionPending,
      replaceTrainingSessionId,
      returnToToday,
      user?.id,
    ],
  );
  useEffect(() => {
    if (queuedGradeError === "training_session_superseded") handleTrainingSessionSuperseded();
  }, [handleTrainingSessionSuperseded, queuedGradeError]);
  const recoverUnavailableReservedCard = useCallback(() => {
    void loadNextWord({ emptyOutcome: "session-complete" });
  }, [loadNextWord]);
  useUserEventHints(user?.id, ["training.changed"], async () => {
    if (sessionAuthority.ownerToken.sessionId) await validateTrainingSessionAuthority();
  });
  useUserEventHints(user?.id, ["learning.changed"], actualChange => {
    // A domain hint can cover several changed entries in one transaction.
    publishPlatformV2CardStateChanged(undefined, actualChange);
  });
  useEffect(() => {
    if (!closedPreview) return;
    const dismissIfChanged = () => {
      if (!closedPreview.isCurrent()) setClosedPreview(null);
    };
    dismissIfChanged();
    window.addEventListener("storage", dismissIfChanged);
    window.addEventListener("pageshow", dismissIfChanged);
    return () => {
      window.removeEventListener("storage", dismissIfChanged);
      window.removeEventListener("pageshow", dismissIfChanged);
    };
  }, [closedPreview]);

  const reopening = closedPreview && closedPreview.record.userId === user.id &&
    !runSelection && !trainingSessionId && !specializedSessionId &&
    trainingLanguageCodes.includes(closedPreview.record.languageCode) ? closedPreview : null;
  const handleContinueTrainingSession = useCallback(() => {
    setCandidate(undefined);
    setStartError(null);
    if (reopening) {
      if (!sessionResumeResolved || sessionResumeAttemptedRef.current) return;
      const operation = recoveryOperations.begin("restore");
      sessionResumeAttemptedRef.current = true;
      setSessionResumeResolved(false);
      setSessionResumeScopeResolved(false);
      return reopening.claim(operation.isCurrent).then(claimed => {
        if (!operation.isCurrent()) return;
        sessionResumeAttemptedRef.current = false;
        setClosedPreview(null);
        if (!claimed) {
          setSessionResumeResolved(true);
          setSessionResumeScopeResolved(true);
          return;
        }
        // Re-run the ordinary language, material and server checks on intent.
        materialSetupRequested.current = false;
        setSessionResumeRecord(reopening.record);
      });
    }
    if(specializedSessionId){
      return resumeAfterValidation(validateTrainingSessionAuthority);
    }
    const continueCurrentSession = () => {
      resetFocusQueueState();
      setPresentationResetKey((key) => key + 1);
      if (currentWord) {
        const transitionId = createTrainingTransitionId();
        beginTrainingUserTransition(transitionId, "continue");
        registerTrainingEntryTransition(currentWord.id, transitionId);
        markTrainingEntryPresentationStarted(currentWord.id);
      }
      continueSession();
    };
    const sessionId = trainingSessionIdRef.current;
    if (!sessionId || !user?.id) {
      // A saved run from another tab is not this tab's authority. Continue is
      // an explicit claim of a new run, never a session-less card action.
      if (trainingTodaySetupEnabled && user?.id) {
        return startSession(trainingPilot.initialDraft);
      }
      continueCurrentSession();
      return;
    }
    return resumeAfterValidation(validateTrainingSessionAuthority,()=>{
      if(trainingSessionIdRef.current===sessionId)continueCurrentSession();
    });
  }, [
    specializedSessionId,
    reopening,
    recoveryOperations,
    sessionResumeResolved,
    resumeAfterValidation,
    currentWord,
    resetFocusQueueState,
    continueSession,
    startSession,
    trainingPilot.initialDraft,
    trainingTodaySetupEnabled,
    user?.id,
    validateTrainingSessionAuthority,
  ]);
  useTrainingSessionAuthorityEvents(sessionAuthority, {
    userId:user.id, sessionId:specializedSessionId ?? trainingSessionId,
    visible:destination === "training", returned:returnedToTraining,
  });
  const exitUnsupportedTrainingMode = useCallback(() => {
    setCurrentWord(null);
    returnToToday();
  }, [returnToToday]);
  const hasResumableSession = useTrainingSessionLifecycle(user?.id,
    activeExerciseFamily === "idiom" && idiomSession ? idiomSession :
    activeExerciseFamily === "sentence" && sentenceSession ? sentenceSession :
    trainingSessionId ? {
      sessionId: trainingSessionId,
      completedActions: sessionCompletedActions,
      plannedTotal: latchedSessionPlan?.plannedTotal ?? sessionPlannedTotal,
      exhausted: usableCandidatesExhausted,
    } : null
  );
  useEffect(() => {
    if (!deferredReplayLanguage || !sessionResumeResolved || runSelection || hasResumableSession ||
        trainingPilot.surface === "session" || navigationBlocked || navigationGuardBlocked) return;
    if (deferredReplayLanguage !== setupTrainingLanguage) {
      handleTrainingLanguageChange(deferredReplayLanguage);
    } else {
      setDeferredReplayLanguage(null);
    }
  }, [deferredReplayLanguage, handleTrainingLanguageChange, hasResumableSession, navigationBlocked,
    navigationGuardBlocked, runSelection, sessionResumeResolved, setupTrainingLanguage, trainingPilot.surface]);
  const handleExerciseProgress = useCallback((progress: TrainingSessionProgress) => {
    if (progress.sessionId !== idiomSession?.sessionId && progress.sessionId !== sentenceSession?.sessionId) return;
    setIdiomSession(current => current?.sessionId === progress.sessionId ? { ...current, ...progress } : current);
    setSentenceSession(current => current?.sessionId === progress.sessionId ? { ...current, ...progress } : current);
  }, [idiomSession?.sessionId, sentenceSession?.sessionId]);
  const exitIdiomSession = useCallback(() => {
    // Navigation does not decide completion; the shared lifecycle finalizer
    // retains partial runs and clears terminal resume records.
    returnToToday();
  }, [returnToToday]);
  const trainingSessionPlanScope = React.useMemo(
    () => ({
      listId: trainingFocusFilter.dictionaryScope ? null : wordListId,
      ...(!trainingFocusFilter.dictionaryScope && wordListType ? { listType: wordListType } : {}),
      cardFilter,
      newReviewRatio,
      trainingFilter: trainingFocusFilter,
      sessionSize,
    }),
    [cardFilter, newReviewRatio, sessionSize, trainingFocusFilter, wordListId, wordListType],
  );
  const {
    scopeKey: trainingSessionPlanScopeKey,
    snapshot: trainingSessionPlanSnapshot,
  } = useAuthoritativeTrainingSessionPlan({
    active:
      activeExerciseFamily === "meaning" &&
      Boolean(trainingTodaySetupEnabled) && trainingPilot.surface === "session",
    sessionGeneration: trainingPilot.sessionGeneration,
    userId: user.id,
    modes: enabledModes,
    scope: trainingSessionPlanScope,
  });
  useEffect(() => {
    if (trainingSessionPlanSnapshot && !trainingSessionId && !latchedSessionPlan) {
      setSessionPlannedTotal(
        trainingSessionPlanSnapshot.plan.requestedTotal ??
          trainingSessionPlanSnapshot.plan.plannedTotal,
      );
    }
  }, [latchedSessionPlan, trainingSessionId, trainingSessionPlanSnapshot]);
  const {
    presentation: sessionPresentation,
    isSubsequentCard: isSubsequentSessionCard,
  } = useTrainingSessionPresentation({
    surface: trainingPilot.surface,
    presentedCardKey: currentWord
      ? getTrainingCardKey(currentWord, currentMode)
      : null,
    consumedCardCount: sessionCompletedActions,
    sessionGeneration: trainingPilot.sessionGeneration,
    scopeKey: trainingSessionPlanScopeKey,
    planSnapshot: trainingSessionPlanSnapshot,
    planOverride: latchedSessionPlan,
    resetKey: presentationResetKey,
    remainingDailyExercises: dailyAllowance?.remaining,
  });

  const openTrainingHistory = useCallback(() => {
    onRequestDestination(TRAINING_HISTORY_DESTINATION);
  }, [onRequestDestination]);

  const v2SessionLayoutVisible = Boolean(
    ((activeExerciseFamily === "idiom" && Boolean(idiomSession)) || (activeExerciseFamily === "sentence" && Boolean(sentenceSession)) ||
      v2SessionOwned || (Boolean(trainingSessionId) && usableCandidatesExhausted)) &&
    (!trainingTodaySetupEnabled || trainingPilot.surface === "session"),
  );
  // After a reload the original setup may have been edited or deleted. Use the
  // validated run for its cover, completion counts and subsequent restart.
  const restartDraft = completionDraftRef.current ? {...completionDraftRef.current, sessionSize} : runSelection
    ? selectionDraft({...runSelection, listValue:activeListValue})
    : {...trainingPilot.initialDraft, family:activeExerciseFamily, sessionSize};
  const restartCompletedSession = () => {
    void trainingPilot.startSession(restartDraft, displayedSessionName, {
      ...trainingExtensionOptions(trainingFocusFilter),
      trainingId: sessionTrainingId,
      resumeTopicFromSessionId: words.fromTopic ? trainingSessionId ?? undefined : undefined,
    });
  };
  const sessionChromeVisible =
    trainingTodaySetupEnabled && trainingPilot.surface === "session";
  const showsTrainingOverview = trainingTodaySetupEnabled && trainingPilot.surface !== "session";
  const displayedSessionName = sessionDisplayName ||
    (!trainingFocusFilter.dictionaryScope ? wordListLabel : undefined) ||
    getUiMessages(onboardingLang).trainingOverview.currentTraining;
  const exercise = activeExerciseFamily === "idiom" ? idiomSession : activeExerciseFamily === "sentence" ? sentenceSession : null;
  type PracticeSource = CollectionPreview | { title: string; language: string; material: Partial<TrainingSetupDraft> };
  const [practiceRequest, setPracticeRequest] = useState<{owner:string; collection:PracticeSource}>();
  useEffect(() => {
    if (!continuation || entryStatus !== "pending") return;
    if (dailyLimitReached) collectionEvent("daily_limit", continuation.slug);
  }, [continuation, dailyLimitReached, entryStatus]);
  const finishEntry = (status: "started" | "dismissed") => {
    if (!entry) return;
    setEntryStatus(status);
    replaceBackLayerRoute(() => finishCollectionEntry(entry.slug));
  };
  const [launchEntry,setLaunchEntry] = useState(false);
  const [guestChoice, setGuestChoice] = useState<"tour" | "continue">();
  const guestRegistration = Boolean(startupSnapshot.guestRegistration && continuation);
  // Claiming guest progress happens before this shell mounts. Keep the selected
  // collection on screen until the learner decides who initiates the first Start.
  const offerPending = guestRegistration && !guestChoice && !launchEntry && !invitationCode &&
    !wordId && !hasResumableSession && !runSelection && dailyAllowance?.remaining !== 1;
  const entryReady = learnerConfiguration.ready && !learnerConfiguration.learningLanguageChoices && !languageConfirmation;
  const resumeEntry = entry?.resume && !guestRegistration;
  const requestedTopic = entry && (launchEntry || resumeEntry) && !dailyLimitReached && entryReady ? entry : null;
  const libraryPractice = destination === "library" && practiceRequest?.owner === user.id &&
    practiceRequest.collection.language === currentTrainingLanguage ? practiceRequest.collection : undefined;
  const practice = requestedTopic ?? (dailyLimitReached ? undefined : libraryPractice);
  useEffect(() => {
    if (!practiceRequest || practice) return;
    setPracticeRequest(undefined);
    if (libraryPractice && dailyLimitReached) onRequestDestination("training");
  }, [dailyLimitReached, libraryPractice, onRequestDestination, practice, practiceRequest]);
  const canPracticeFeatured = (collection: CollectionPreview) =>
    listOptions.some(item => item.value === `curated:${collection.listId}` && !item.disabled);
  const practiceModes = trainingPilot.scenarioOptions.find(option => option.value === "understanding")?.modes ?? [];
  // Training and Picks share one account revision. A paused run can leave
  // the Training setup screen unmounted while the Library is open.
  const trainingSetups = useAccountTrainingSetups(trainingTodaySetupEnabled &&
    (trainingPilot.surface !== "session" || destination === "library") ? user.id : undefined);
  const pickDraft = (collection: Pick<CollectionPreview, "listId">) =>
    topicDraft({id:collection.listId, personal:false}, practiceModes, defaultSessionSize);
  const practiceDraft = practice && ("material" in practice
    ? meaningPracticeDraft(practice.material, practiceModes, defaultSessionSize)
    : requestedTopic && (requestedTopic.resume || guestRegistration) ? { ...pickDraft(practice), modes:["word-to-definition" as const], cardFilter:"new" as const } : pickDraft(practice));
  const startTopic = async (draft:TrainingSetupDraft, title:string): Promise<"started" | "empty" | "failed"> => {
    emptyWordPlan.current = false;
    const started = await trainingPilot.startSession(draft, title);
    if (!started) return emptyWordPlan.current ? "empty" : "failed";
    setOpenTrainingEditor(false);
    return "started";
  };
  function browseCollection(collection: {id:string; name:string; ownership:"owned"|"received"} | {editorialId:string}, contentLanguageCode:string) {
    if (navigationBlocked || navigationGuardBlocked) return;
    setHistoryMeaningIntent({ownerId:user.id, key:crypto.randomUUID(), contentLanguageCode,
      ...("editorialId" in collection ? collection : {collection})});
    onRequestDestination("library");
  }
  const words = useWordProgress({
    enabled: true,
    owner: user.id, language: currentTrainingLanguage, destination, progress, onNavigate:onRequestDestination,
    sessionId: specializedSessionId ?? trainingSessionId,
    sessionDraft: restartDraft, sessionName: displayedSessionName,
    lists: listOptions,
    onOpenTopicLibrary: topic => {
      browseCollection(topic.personal ? {id:topic.id, name:topic.title, ownership:"owned"}
        : {editorialId:topic.id}, currentTrainingLanguage);
    },
    onReturnToPick: pickId => {
      setCatalogRequest({ownerId:user.id, language:currentTrainingLanguage, pickId});
      onRequestDestination("library");
    },
    onFindWords: () => {
      setCatalogRequest({ownerId:user.id, language:currentTrainingLanguage, tab:"words"});
      onRequestDestination("library");
    },
    inSession: trainingPilot.surface === "session", finished: usableCandidatesExhausted,
    exit: () => { setOpenTrainingEditor(false); trainingPilot.returnToToday(); },
    blocked: !trainingTodaySetupEnabled || navigationBlocked || navigationGuardBlocked || !sessionResumeResolved ||
      trainingPilot.startPending || trainingSetupPrerequisites !== "ready" ||
      trainingPilot.scenarioLoading || (hasResumableSession && cardPreparationStatus === "pending"),
    canLaunch: topic => trainingSetupPrerequisites === "ready" && !trainingPilot.scenarioLoading &&
      isTrainingSetupDraftSupported(topicDraft(topic, undefined, defaultSessionSize), trainingPilot.scenarioOptions) &&
      isTrainingSetupMaterialAvailable(topicDraft(topic, undefined, defaultSessionSize), listOptions, dictionaryOptions),
    async launch(topic) {
      return startTopic(topicDraft(topic, undefined, defaultSessionSize), topic.personal ? wordMapCopy.collectionSession(topic.title) : topic.title);
    },
  });
  // A finished short plan can also exhaust the collection. Check the same recipe
  // that restart will use before offering another session.
  const nextPlan = useTrainingAvailability({
    ownerId: user.id,
    recipe: words.fromTopic && sessionChromeVisible && usableCandidatesExhausted && destination === "training" &&
      activeExerciseFamily === "meaning" ? { languageCode: currentTrainingLanguage, draft: restartDraft } : null,
    refresh: trainingSessionId ?? undefined,
  });
  const checkingNextPlan = nextPlan.status === "loading" || (nextPlan.status === "ready" && nextPlan.refreshing);
  const noNextPlan = nextPlan.status === "ready" && !nextPlan.refreshFailed && !nextPlan.refreshing &&
    !nextPlan.value.newCards && !nextPlan.value.dueToday;
  const closeTrainingSession = () => {
    if (!words.returnToTopic()) trainingPilot.returnToToday();
  };
  const sessionChrome = sessionChromeVisible
    ? {
        interfaceLanguage: onboardingLang,
        scenario: activeScenario,
        mode: currentMode,
        cardFilter,
        presentation: sessionPresentation,
        unlimited: sessionSize === "all-due-today",
        sessionName: displayedSessionName,
        onHistory: openTrainingHistory,
        historyButtonRef,
        onClose: closeTrainingSession,
        disabled: navigationBlocked,
      }
    : null;
  useLatchedTranslationBuffer({
    ownerId: user.id,
    sessionId: destination === "training" && (activeExerciseFamily === "meaning" || activeExerciseFamily === "word-in-context") ? trainingSessionId : null,
    currentEntryId: currentWord?.id,
    currentCardTypeId: currentMode,
    targetLanguageCode: trainingTargets.primary,
    additionalTargetLanguageCode: trainingTargets.secondary,
  });

  const trainingSessionChrome = sessionChrome;
  const trainingSessionFooter: FooterStatsProps = {
    stats,
    statsStatus: trainingStatsStatus,
    cardFilter,
    onCardFilterChange: handleCardFilterChange,
    language: currentTrainingLanguage,
    onLanguageChange: handleTrainingLanguageChange,
    languageOptions: trainingLanguageOptions,
    activeList,
    activeListName: wordListLabel,
    activeListValue,
    listOptions,
    listChangePending:selectionSaving,
    onListChange: handleFooterListChange,
    onOpenSettings: openAppSettings,
    activeScenarioName: trainingScenarioLabel("nl", activeScenario),
    initialReviewDue,
    inlineControlsEnabled: !trainingTodaySetupEnabled,
    compact: v2SessionOwned,
    interfaceLanguage: onboardingLang,
  };
  const trainingSessionNotice: TrainingSessionNoticeInput | null =
    acceptedTransitionLoadStalled
      ? {
          kind: "error",
          message: platformV2Message(
            onboardingLang,
            "senseCard.training.temporaryFailure",
          ),
          retryLabel: platformV2Message(
            onboardingLang,
            "senseCard.training.retry",
          ),
          retryDisabled: actionLoading,
          onRetry: () => void retryAcceptedTransitionLoad(),
        }
      // TrainingGradeDeliveryNotice owns rejected grades, including after navigation.
      : nextCardOverrideNotice
        ? { kind: "status", message: nextCardOverrideNotice }
        : null;
  const appRelease = useAppRelease(user.id, navigationBlocked || (hasResumableSession && v2SessionLayoutVisible) || trainingPilot.status === "preparing", onboardingLang);
  const studyTimeEnabled = !dailyLimitReached && !gamesActive && destination === "training" && !assistantOpen && !detailsOpen && !showHotkeys && !showLanguageSelection && !navigationBlocked && !loadingWord && !sessionAuthorityChecking;
  const commercialEnabled = useCommercialEnabled();
  const assistantUpgradeAvailable = useCheckoutAvailable(user.id, assistantOpen || destination === "library");
  const [premiumEntry, setPremiumEntry] = useState<"checking" | "onboarding" | "settings" | "assistant" | "dictation" | "training" | null>(null);
  const sawOnboardingOffer = useRef(false);
  const premiumOpener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!commercialEnabled || premiumEntry !== "checking") return;
    const controller = new AbortController();
    async function checkOffer() {
      try {
        const mode = await fetchBillingMode(controller.signal) ?? "sandbox";
        const catalog = await (mode === "live" ? fetchLiveCatalog(controller.signal) : fetchSandboxCatalog(controller.signal));
        if (!catalog.checkoutReady || controller.signal.aborted) return;
        const options = {
          headers: await authenticatedJsonHeaders(user.id), signal: controller.signal, cache: "no-store" as const,
        };
        const [response, assistant] = await Promise.all([
          fetch(`/api/billing/${mode}/access`, options),
          fetch("/api/library/card-assistant", options).catch(() => null),
        ]);
        if (!response.ok) return;
        const { access } = await response.json() as { access: SandboxAccess };
        const learner = assistant?.ok ? await assistant.json() : null;
        if (!controller.signal.aborted && access.active === false && learner?.allowances?.premium !== true) {
          setPremiumEntry("onboarding");
        }
      } catch {
        // Access to the app does not depend on billing availability.
      } finally {
        if (!controller.signal.aborted) setPremiumEntry(entry => entry === "checking" ? null : entry);
      }
    }
    void checkOffer();
    return () => controller.abort();
  }, [commercialEnabled, premiumEntry, user.id]);

  const premiumOpen = commercialEnabled && premiumEntry !== null && premiumEntry !== "checking";
  useEffect(() => {
    if (!premiumOpen) {
      premiumOpener.current?.focus({ preventScroll: true });
      premiumOpener.current = null;
    }
  }, [premiumOpen]);

  const finishCoreOnboarding = async () => {
    await completeOnboarding();
    if (guestChoice === "tour") {
      onRequestDestination("training");
      return true;
    }
    if (!commercialEnabled || initialPreferences.preferences.onboardingCompleted || sawOnboardingOffer.current) return false;
    sawOnboardingOffer.current = true;
    setPremiumEntry("checking");
    return true;
  };
  const onboardingDestination = (topic:TourTopic,step:number):AppDestination => {
    const id=tourFlows[topic][step]?.id;
    if(topic==='languages'||topic==='core'&&step<2||topic==='appearance'&&step===0)return 'settings';
    return ['collections','stats','sharing','incoming'].includes(topic)&&step>0&&!(topic==='collections'&&['training','create','source','source-pick','exercises','directions','save','name','done'].includes(id))?'library':'training';
  };
  const prepareOnboarding = (topic:TourTopic,step:number) => {
    const id=tourFlows[topic][step]?.id;
    if(topic==='languages'||topic==='core'&&step<2){setOnboardingNavigation(value=>value+1);setOnboardingSection('languages');onRequestDestination('settings');return;}
    if(topic==='appearance'&&step===0){setOnboardingNavigation(value=>value+1);setOnboardingSection('appearance');onRequestDestination('settings');return;}
    const inLibrary=(['collections','stats','sharing','incoming'].includes(topic)&&step>0&&!(topic==='collections'&&['training','create','source','source-pick','exercises','directions','save','name','done'].includes(id)));
    if(inLibrary) onRequestDestination('library');
    else onRequestDestination('training');
    if(step===0 && !['languages','appearance'].includes(topic)) {setOpenTrainingEditor(false);trainingPilot.returnToToday();}
    if(['collections','stats'].includes(topic)&&step===0)setOnboardingSearch({key:crypto.randomUUID(),query:currentWord?.headword??(currentTrainingLanguage==='nl'?'bank':'')});
  };
  const pauseOnboarding=()=>{setOnboardingNavigation(value=>value+1);setOnboardingSection('onboarding');onRequestDestination('settings');};
  const openLearningLanguages = () => {
    setOnboardingNavigation(value => value + 1);
    setOnboardingSection("languages");
    onRequestDestination("settings");
  };
  const firstRunAvailable = !onboardingCompleted &&
    sessionResumeResolved && !invitationCode && !hasResumableSession && !runSelection &&
    !navigationBlocked && !wordId;
  const languageChoices = learnerConfiguration.learningLanguageChoices;
  const trainingEntry = presentedCard?.group.entries.find(entry => entry.kind === "sense-card" && entry.entryId === presentedCard.entry.entryId);
  const trainingContext = visibleDestination === "training" && presentedCard?.userId === user.id &&
    presentedCard && (presentedCard.sessionId ?? null) === (specializedSessionId ?? trainingSessionId ?? null) &&
    (specializedSessionId || presentedCard.entry.entryId === currentWord?.id) && trainingEntry?.kind === "sense-card" ? (() => {
      const languageCode = presentedCard.group.dictionary.sourceLanguageCode ?? currentTrainingLanguage;
      if (presentedCard.pendingMeaning) {
        return {
          pendingMeaning: true, presentationIdentity: presentedCard.presentationIdentity,
          entryId: null, word: "", languageCode, definition: "", translation: null, ordinal: null,
          query: "", scope: "", searchCategory: "headwords" as const, libraryScope: {dictionaryIds:null},
        };
      }
      // A sentence answer can also be present as a dictionary example.
      // Until reveal, project only the visible side of specialized exercises.
      const promptOnly = specializedSessionId && presentedCard.cardSide === "front" && presentedCard.exercise;
      const word = promptOnly ? promptOnly.prompt : presentedCard.group.header.text;
      const material = withoutSourceTranslations(trainingEntry, languageCode);
      const nodes = promptOnly ? [] : projectPlatformV2SenseContent(material).orderedNodes;
      const definition = nodes.find(node => node.contentNodeId === trainingEntry.summaryContentNodeId) ?? nodes.find(node => node.kind === "definition");
      const translation = !promptOnly && material.translation?.status === "ready" && material.translation.isFresh ? material.translation : null;
      const editable = Boolean(presentedCard.group.dictionary.isOwnPersonal);
      return {
        entryId: trainingEntry.entryId, word, languageCode, definition: definition?.text ?? "",
        examples: nodes.filter(node => node.kind === "example").map(node => node.text),
        translation: [translation?.text, ...(translation?.alternativeTexts ?? []), definition?.translation].filter(Boolean).join(" · ") || null,
        ordinal: trainingEntry.meaningOrdinal, editable, cardSide: presentedCard.cardSide,
        exercise: promptOnly ? { prompt: promptOnly.prompt } : presentedCard.exercise,
        query: "", scope: "", searchCategory: "headwords" as const, libraryScope: {dictionaryIds:null},
        cardTypeId: presentedCard.cardTypeId,
        presentationIdentity: presentedCard.presentationIdentity ?? (presentedCard.onOpenExclusion
          ? JSON.stringify([presentedCard.sessionId, currentPresentationIdentity]) : undefined),
        onOpenExclusion: presentedCard.onOpenExclusion ? () => {
          if (presentedTrainingCardRef.current === presentedCard && !navigationBlocked && !navigationGuardBlocked) {
            presentedCard.onOpenExclusion?.();
          }
        } : undefined,
        onEditPersonal: editable ? () => {
          if (navigationBlocked || navigationGuardBlocked) return;
          setHistoryMeaningIntent({ownerId:user.id,key:crypto.randomUUID(),entryId:trainingEntry.entryId,headword:presentedCard.group.header.text,contentLanguageCode:languageCode,editPersonal:true});
          onRequestDestination("library");
        } : undefined,
      };
    })() : null;
  const assistantContext = destination === "library" ? libraryAssistantContext : trainingContext;
  const trainingStartupVisible = !trainingTodaySetupEnabled || destination !== "training" ||
    (homeStartupSettled && trainingPilot.status !== "preparing" && trainingPilot.status !== "error");
  const firstRunConfirmation = languageConfirmation?.owner === user.id ? languageConfirmation : undefined;
  const learningLanguages = accountMaterial?.snapshot?.document.learningLanguages;
  useEffect(() => {
    if (accountMaterial?.status !== "ready" ||
        !sessionResumeResolved || hasResumableSession || runSelection || navigationBlocked ||
        openTrainingEditor || trainingPilot.surface === "session" || languageChoices || firstRunConfirmation) return;
    if (!learningLanguages?.length || learningLanguages.some(item => item.code === setupTrainingLanguage && !item.paused)) return;
    const activeLanguage = learningLanguages.find(item => !item.paused);
    if (activeLanguage) handleTrainingLanguageChange(activeLanguage.code);
  }, [accountMaterial?.status, destination, firstRunConfirmation, handleTrainingLanguageChange,
    hasResumableSession, languageChoices, learningLanguages, navigationBlocked, openTrainingEditor,
    runSelection, sessionResumeResolved, setupTrainingLanguage, trainingPilot.surface]);
  return (
    <OnboardingProvider key={user.id} userId={user.id} language={onboardingLang}
      initialLanguagesChosen={firstRunGuide || initialPreferences.preferences.onboardingInitialLanguagesChosen === true}
      autoStart={!continuation && learnerConfiguration.ready && !languageChoices && !firstRunConfirmation && firstRunAvailable &&
        trainingStartupVisible && firstRunMaterialState(accountMaterial, currentTrainingLanguage) === "available"}
      port={{prepare:prepareOnboarding,pause:pauseOnboarding,canNavigate:!navigationBlocked&&!navigationGuardBlocked,destination,isPrepared:(topic,step)=>destination===onboardingDestination(topic,step),interrupted:(topic,step)=>destination==='settings'&&onboardingDestination(topic,step)!=='settings',completeCore:finishCoreOnboarding,enter:(topic,step)=>{if(topic==='appearance'&&step===1){setOpenTrainingEditor(false);trainingPilot.returnToToday();onRequestDestination('training');}}}}>
    <CollectionSelectionContext.Provider value={{userId:user.id,languageCode:currentTrainingLanguage,onTrainingResolved:(ids,rows)=>rememberTrainingReferences(ids,rows.map(row=>({id:row.id,name:row.name,type:'user',ownership:row.ownership,item_count:row.availableItemCount,available_item_count:row.availableItemCount})))}}>
    <CardTranslationLanguagesProvider ownerId={user.id} primary={translationLang} secondary={secondaryTranslationLang}>
    <TrainingStartupGate
      pending={trainingTodaySetupEnabled && destination === "training" && trainingPilot.surface !== "session" && !openTrainingEditor &&
        (!homeStartupSettled || trainingPilot.status === "preparing")}
      recovery={trainingTodaySetupEnabled && destination === "training" && trainingPilot.surface !== "session" && !openTrainingEditor && trainingPilot.status === "error"
        ? { onRetry: () => void trainingPilot.retry() } : undefined}
      interfaceLanguage={onboardingLang}
    >
    <TrainingShortcutContext.Provider value={{
      bindings: shortcutBindings,
      account: shortcutPreferences,
      showBadges: showShortcutBadges,
      enabled: destination === "training" && !dailyLimitReached && !navigationGuardBlocked && !assistantOpen && !detailsOpen && !showHotkeys && !premiumOpen,
    }}>
    <TrainingMediaPinsProvider active={destination === "training" && !assistantOpen && !detailsOpen && !showHotkeys && !premiumOpen}
      unlockAudio={unlockAudio}>
    <AppReleaseContext.Provider value={appRelease}>
    <AssistantShortcutContext.Provider value={{host:shortcutHost, owner:shortcutOwner, attach:attachShortcut, showGeneral:showGeneralAssistant, close:closeAssistant}}>
    <AssistantLauncherContext.Provider value={{
      open: assistantOpen,
      toggle: opener => {
        if (assistantOpen) closeAssistant();
        else if (!resumeShortcut.current?.(opener)) {
          resumeShortcut.current = null;
          assistantOpener.current = opener;
          setAssistantVisibility("open");
        }
      },
    }}>
    <TrainingGradeDeliveryNotice key={user.id} userId={user.id} language={onboardingLang} />
    <WordGamesContext.Provider value={games.access}>
    <AppFrame
      learningLanguage={<LearningLanguageSwitcher locale={onboardingLang} value={currentTrainingLanguage}
        languages={accountMaterial?.snapshot
          ? materialLearningLanguages(accountMaterial.snapshot.document, accountMaterial.catalog)
              .filter(item => !item.paused).map(item => item.code)
          : []}
        save={async code => {
          setLanguageSwitchPending(true);
          try {
            const result = await updateUserPreferences({userId:user.id, languageCode:code});
            if (result?.error) throw result.error;
          } finally {
            setLanguageSwitchPending(false);
          }
        }}
        disabled={accountMaterial?.status !== "ready" || accountMaterial.saveStatus === "saving" ||
          navigationBlocked || navigationGuardBlocked || !sessionResumeResolved || games.pending ||
          games.playing || trainingPilot.startPending || openTrainingEditor || !!languageChoices ||
          (visibleDestination === "training" && v2SessionLayoutVisible)}
        onManage={openLearningLanguages}
        onChange={code => {
          if (gamesActive) games.close();
          parkTrainingSession(user.id);
          announceStarterLanguageSelection(user.id, code);
          onSwitchLanguage({
            ...startupSnapshot, interfaceLanguage:onboardingLang,
            preferences:{...initialPreferences, languageCode:code, themePreference, audioQuality,
              activeScenario:setupActiveScenario, cardFilter:setupCardFilter, modesEnabled:setupEnabledModes,
              newReviewRatio:setupNewReviewRatio, translationLang, secondaryTranslationLang,
              preferences:{...initialPreferences.preferences,
                onboardingLanguage:onboardingLang, onboardingCompleted}},
          });
        }}/>}
      assistantOpen={assistantOpen}
      trainingAssistant={destination === "training" && Boolean(sessionChrome || specializedSessionId)}
      onCloseAssistant={closeAssistant}
      assistantPanel={assistantVisibility !== "unused" && (<>
        <div ref={setShortcutHost} hidden={!shortcutOwner} className="h-full min-h-0"/>
        <div hidden={Boolean(shortcutOwner)} className="h-full min-h-0">
        <GlobalAssistantPanel active={assistantOpen && !shortcutOwner} userId={user.id} interfaceLanguage={onboardingLang}
          destinationLabel={appDestinationLabel(onboardingLang, destination)}
          translationLanguage={targetsFor(assistantContext?.languageCode ?? currentTrainingLanguage).primary}
          languageCode={assistantContext?.languageCode ?? currentTrainingLanguage}
          context={assistantContext}
          trainingFacts={destination === "training" ? assistantTrainingFacts : undefined}
          onOpenFeedback={text => {
            if (navigationBlocked || navigationGuardBlocked) return;
            setFeedbackDraft({ section: "feedback", userId: user.id, text, origin: feedbackDraft?.origin ?? destination });
            onRequestDestination("settings");
            closeAssistant();
          }}
          onEditTraining={trainingTodaySetupEnabled ? trainingId => {
            if (navigationBlocked || navigationGuardBlocked) return;
            setMaterialSetupIntent(null);
            setSavedTrainingEditIntent({ userId: user.id, trainingId });
            trainingPilot.returnToToday();
            onRequestDestination("training");
            if (window.matchMedia("(max-width: 700px)").matches) closeAssistant();
          } : undefined}
          onPrepareTraining={trainingTodaySetupEnabled ? (collection, languageCode) => {
            if (navigationBlocked || navigationGuardBlocked) return;
            const source = librarySelectionToTraining({languageCode, query:"", filters:{parts:[],article:null},
              collection:{id:collection.id,type:"user"}});
            void refreshAvailableLists();
            openMaterialSetup(source);
            if (window.matchMedia("(max-width: 700px)").matches) closeAssistant();
          } : undefined}
          onEditorDraft={(draft, language, key) => openAssistantDrafts([{...draft, sessionKey: key}], language, draft.word)}
          onEditorDrafts={(drafts, language, key, target) => openAssistantDrafts(drafts.map(draft => ({
            ...draft, importCollection: target && prepareImportCollection(target, key, draft.word),
            sessionKey: JSON.stringify(["passage", key, draft.word.trim().normalize("NFC").toLowerCase()]),
          })), language, "")}
          onOpenDictionary={dictionary => {
            if (navigationBlocked || navigationGuardBlocked) return;
            setHistoryMeaningIntent({key:crypto.randomUUID(),ownerId:user.id,dictionaryId:dictionary.id,contentLanguageCode:dictionary.languageCode});
            onRequestDestination("library");
            if (window.matchMedia("(max-width: 700px)").matches) closeAssistant();
          }}
          onOpenCollection={(collection, contentLanguageCode) => {
            if (navigationBlocked || navigationGuardBlocked) return;
            setHistoryMeaningIntent({key:crypto.randomUUID(), ownerId:user.id, collection, contentLanguageCode});
            onRequestDestination("library");
            if (window.matchMedia("(max-width: 700px)").matches) closeAssistant();
          }}
          onSelect={(hit, languageCode) => {
            if (navigationBlocked || navigationGuardBlocked) return;
            setHistoryMeaningIntent({
              key: crypto.randomUUID(), ownerId: user.id, entryId: hit.entryId, headword: hit.word,
              contentLanguageCode: languageCode,
              preserveSearch: assistantContext?.languageCode === languageCode,
            });
            onRequestDestination("library");
            if (window.matchMedia("(max-width: 700px)").matches) closeAssistant();
          }}
          onClose={closeAssistant}
          onPremiumRequired={assistantUpgradeAvailable ? (opener, feature) => {
            premiumOpener.current = opener ?? null;
            setPremiumEntry(feature === "dictation" ? "dictation" : "assistant");
          } : undefined}
        />
        </div>
      </>)}
      diagnostics={process.env.NODE_ENV === "development" ? <DevDatabaseWarning /> : undefined}
      activeDestination={destination}
      interfaceLanguage={onboardingLang}
      themePreference={themePreference}
      settingsActive={!gamesActive && settingsActive}
      blockedByOverlay={premiumOpen || languageSwitchPending}
      navigationDisabled={navigationBlocked}
      utilitiesDisabled={games.pending || languageSwitchPending}
      immersive={gamesActive ? games.playing : visibleDestination === "training" && v2SessionLayoutVisible}
      onNavigate={gamesActive ? games.go : words.navigate}

      onCycleTheme={cycleThemePreference}
      onOpenSettings={gamesActive ? () => games.go("settings") : openAppSettings}
    >
      {gamesActive && <React.Suspense fallback={null}><GameHost
        key={user.id + ":" + games.visit}
        userId={user.id}
        onPendingChange={games.setPending}
        language={onboardingLang === "ru" ? "ru" : "en"}
        source={games.source}
        returnTo={games.source?.kind === "topic" ? "progress" : games.source ? "library" : undefined}
        onClose={games.close}
        onPlayingChange={games.setPlaying}
        onOpenLibrary={() => games.go("library")}
      /></React.Suspense>}
      <BackLayerScope enabled={!gamesActive && destination === "training"}>
      <div
        data-colour-mode={"app"}
        tabIndex={-1}
        role="region"
        aria-label={getUiMessages(onboardingLang).navigation.training}
        data-training-session-layout={v2SessionLayoutVisible ? "v2" : undefined}
        aria-hidden={visibleDestination !== "training"}
        data-training-today-setup={
          trainingTodaySetupEnabled ? "enabled" : "disabled"
        }
        data-training-pilot-surface={trainingPilot.surface}
        className={`${practiceTheme.theme} ${visibleDestination === "training" ? "flex" : "hidden"} h-full min-h-0 flex-col overflow-hidden bg-transparent text-slate-900 dark:text-slate-100 ${
          v2SessionLayoutVisible
            ? `font-sense-sans ${sessionStyles.viewport} ${sessionStyles.viewportApproved}`
            : ""
        }`}
      >
        {dailyLimitReached && <DailyExerciseLimit
          userId={user.id}
          language={onboardingLang}
          completed={dailyAllowance?.used}
          resetsAt={dailyAllowance?.resetsAt}
          onExit={trainingPilot.surface === "session" ? closeTrainingSession : undefined}
          onUpgrade={opener => {
            premiumOpener.current = opener;
            setPremiumEntry("training");
          }}
        >
          {entry && !showsTrainingOverview && <ActionButton onClick={() => finishEntry("dismissed")}>
            {formatUiMessage(getUiMessages(onboardingLang).common.closePanel, {title:entry.title})}
          </ActionButton>}
          {trainingPilot.surface==="session" && activeExerciseFamily==="meaning" &&
            <TrainingSourceResult owner={user.id} language={currentTrainingLanguage} draft={restartDraft}
              name={displayedSessionName} sessionId={trainingSessionId}/>}
          {trainingPilot.surface==="session" && games.access && !games.active &&
            <GameInvitation key={user.id} userId={user.id} language={onboardingLang} open={()=>games.access?.onOpen()}/>}
        </DailyExerciseLimit>}
        <div className={dailyLimitReached && (!trainingTodaySetupEnabled || trainingPilot.surface === "session") ? "hidden" : "contents"}>
        {showsTrainingOverview ? (
          <SelectedCollection.Provider value={entry ? {
            topic:entry, start:()=>setLaunchEntry(true), dismiss:()=>finishEntry("dismissed"), blocked:dailyLimitReached
          }:null}>
          <AccountTrainingTodaySetup
            account={trainingSetups}
            dailyLimitReached={dailyLimitReached}
            wordProgress={words.glimpse}
            pauseOverviewReads={visibleDestination === "statistics"}
            assistantFacts={assistantTrainingFacts}
            onStartupReady={handleHomeStartupReady}
            onEditorVisibilityChange={setOpenTrainingEditor}
            startupPresentationManaged
            initialView={openTrainingEditor ? "setup" : "today"}
            materialIntent={sessionResumeScopeResolved ? materialSetupIntent : null}
            savedPickIntent={savedPickIntent}
            onSavedPickConsumed={() => setSavedPickIntent(undefined)}
            savedTrainingEditIntent={savedTrainingEditIntent}
            onSavedTrainingEditIntentConsumed={consumeSavedTrainingEditIntent}
            onMaterialIntentConsumed={() => setMaterialSetupIntent(null)}
            userId={user.id}
            trainingLanguageCode={catalogLanguage}
            chosenTrainingLanguage={chosenTrainingLanguage?.owner === user.id ? chosenTrainingLanguage.code : undefined}
            trainingLanguageOptions={trainingLanguageOptions}
            trainingLanguageLoading={!trainingLanguagesResolved || !listHydrated || hydratedLanguage !== catalogLanguage}
            onTrainingLanguageChange={code => {
              if (navigationBlocked || navigationGuardBlocked || trainingPilot.startPending) return;
              if (hasResumableSession && runSelection) {
                setCandidate({sessionId:runSelection.sessionId,language:code});
              } else handleTrainingLanguageChange(code);
            }}
            onManageLanguages={openLearningLanguages}
            onBrowseEditorial={previewCollections.length > 0 && hasEditorialCollections(readableLists, catalogLanguage)
              ? (listId, language) => {
                setCatalogRequest({ownerId:user.id, language:language ?? catalogLanguage, listId});
                onRequestDestination("library");
              } : undefined}
            onBrowseCollection={browseCollection}
            onBrowseLabel={(labelScope, contentLanguageCode) => {
              if (navigationBlocked || navigationGuardBlocked) return;
              setHistoryMeaningIntent({ownerId:user.id,key:crypto.randomUUID(),labelScope,contentLanguageCode});
              onRequestDestination("library");
            }}
            onOpenLibrary={() => onRequestDestination("library")}
            interfaceLanguage={onboardingLang}
            translationTargetLanguageCode={translationLang}
            secondaryTranslationTargetLanguageCode={secondaryTranslationLang}
            status={trainingPilot.status}
            startError={startError ?? trainingLoadError}
            initialDraft={trainingPilot.initialDraft}
            stats={stats}
            statsStatus={trainingStatsStatus}
            sessionResumeStatus={sessionResumeStatus}
            onRetryResume={() => void trainingPilot.retry()}
            cardPreparationStatus={cardPreparationStatus}
            startBlocked={
              dailyLimitReached || navigationBlocked || navigationGuardBlocked ||
              trainingSetupPrerequisites !== "ready" ||
              !sessionResumeResolved ||
              (Boolean(trainingSessionId) && loadingWord)
            }
            continueDisabled={
              dailyLimitReached || navigationBlocked || navigationGuardBlocked || trainingPilot.startPending ||
              (reopening ? !sessionResumeResolved : cardPreparationStatus !== "ready") ||
              (!trainingSessionId &&
                (trainingSetupPrerequisites !== "ready" ||
                  trainingPilot.scenarioLoading ||
                  trainingPilot.startPending))
            }
            onRetryStats={() => void loadStats(undefined, "RETRY")}
            onRetryCard={() => void trainingPilot.retry()}
            scenarios={trainingPilot.scenarioOptions}
            lists={listOptions}
            dictionaries={dictionaryOptions}
            dictionariesLoading={dictionariesLoading}
            sources={trainingPilot.sourceOptions}
            startPending={trainingPilot.startPending}
            scenarioLoading={trainingPilot.scenarioLoading}
            replacementWarning={sessionReplacementWarning}
            hasOwnedSession={hasResumableSession || Boolean(reopening)}
            emptyTraining={emptyTraining}
            ownedSession={reopening ? reopening.overview : activeExerciseFamily === "idiom" && idiomSession ? {languageCode:currentTrainingLanguage,trainingId:sessionTrainingId,draft:restartDraft,reviewTiming:trainingFocusFilter.reviewTiming,id:idiomSession.sessionId,completed:idiomSession.completedActions,total:idiomSession.plannedTotal} : activeExerciseFamily === "sentence" && sentenceSession ? {languageCode:currentTrainingLanguage,trainingId:sessionTrainingId,draft:restartDraft,reviewTiming:trainingFocusFilter.reviewTiming,id:sentenceSession.sessionId,completed:sentenceSession.completedActions,total:sentenceSession.plannedTotal} : trainingSessionId ? {languageCode:currentTrainingLanguage,trainingId:sessionTrainingId,draft:restartDraft,reviewTiming:trainingFocusFilter.reviewTiming,id:trainingSessionId,completed:sessionCompletedActions,total:latchedSessionPlan?.plannedTotal??sessionPlannedTotal} : undefined}
            activeSessionLabel={reopening ? reopening.record.sessionName : sessionDisplayName || (
              activeExerciseFamily === "idiom"
                ? localizedField("trainingScreen", "idiomTraining")[onboardingLang]
                : trainingFocusFilter.dictionaryScope
                  ? undefined
                  : wordListLabel || undefined)
            }
            onLoadTraining={(training, options) => {
              if (hasResumableSession || (training.id === sessionTrainingId && !options?.recalculate)) return;
              beginSessionScopeChange();
              setIdiomSession(null); setSentenceSession(null); setCurrentWord(null);
              setEmptyTraining(undefined); completionDraftRef.current = null;
              resetFocusQueue();
            }}
            onContinue={handleContinueTrainingSession}
            onStart={async (draft, name, options) => { const started = await trainingPilot.startSession(draft, name, options); if (started) setOpenTrainingEditor(false); return started; }}
            onRetry={() => void trainingPilot.retry()}
          />
          </SelectedCollection.Provider>
        ) : activeExerciseFamily === "idiom" && idiomSession ? (
          <TrainingIdiomSession
            presentationActive={visibleDestination === "training" && !dailyLimitReached}
            limitSpeculation={limitExerciseSpeculation}
            interactionDisabled={dailyLimitReached || sessionAuthorityChecking}
            authorityRefreshing={sessionAuthorityRefreshing}
            sessionName={displayedSessionName}
            studyTimeEnabled={studyTimeEnabled}
            key={idiomSession.sessionId}
            userId={user.id}
            session={idiomSession}
            cardFilter={cardFilter}
            contentLanguageCode={currentTrainingLanguage}
            translationTargetLanguageCode={trainingTargets.primary}
            interfaceLanguage={onboardingLang}
            pending={trainingPilot.startPending} startFailed={Boolean(startError || trainingLoadError)}
            sessionSize={nextSessionSize} onRestart={restartCompletedSession}
            onEdit={() => { setOpenTrainingEditor(true); trainingPilot.returnToToday(); }}
            onExit={exitIdiomSession}
            onProgress={handleExerciseProgress}
            onSessionSuperseded={()=>handleTrainingSessionSuperseded(runSelection??undefined)}
            onHistory={openTrainingHistory}
            onPlayResolvedAudio={(url, label) => playAudio(url, label)}
            onOpenDetails={handleShowCurrentWordDetails} onCurrentCardContextChange={handleCurrentCardContextChange}
          />
        ) : activeExerciseFamily === "sentence" && sentenceSession && trainingTargets.primary ? (
          <TrainingSentenceSession interactionDisabled={dailyLimitReached || sessionAuthorityChecking} limitSpeculation={limitExerciseSpeculation} authorityRefreshing={sessionAuthorityRefreshing} presentationActive={visibleDestination === "training" && !dailyLimitReached} pending={trainingPilot.startPending} startFailed={Boolean(startError || trainingLoadError)} sessionSize={nextSessionSize} onRestart={restartCompletedSession} onEdit={() => { setOpenTrainingEditor(true); trainingPilot.returnToToday(); }} sessionName={displayedSessionName} studyTimeEnabled={studyTimeEnabled} key={sentenceSession.sessionId} userId={user.id} session={sentenceSession} contentLanguageCode={currentTrainingLanguage} translationTargetLanguageCode={trainingTargets.primary} interfaceLanguage={onboardingLang} onExit={exitIdiomSession} onProgress={handleExerciseProgress} onSessionSuperseded={()=>handleTrainingSessionSuperseded(runSelection??undefined)} onHistory={openTrainingHistory} onPlayResolvedAudio={(url, label) => playAudio(url, label)} onOpenDetails={handleShowCurrentWordDetails} onCurrentCardContextChange={handleCurrentCardContextChange} />
        ) : (
          <TrainingSessionFrame chrome={trainingSessionChrome}>
          {v2SessionOwned && currentWord && v2SessionMode ? (
          <DefinitionLanguage key={JSON.stringify([user.id, trainingSessionId])}>
          <TrainingSenseCardV2Session
            presentationActive={visibleDestination === "training" && !dailyLimitReached}
            studyTimeEnabled={studyTimeEnabled}
            key={JSON.stringify([user.id, trainingSessionId, currentPresentationIdentity ??
              `${currentWord.id}:${currentMode}`, activeExerciseFamily === "word-in-context" ? trainingTargets.primary : null])}
            cacheOwnerId={user.id}
            nextTransitionId={nextTransitionId ?? undefined}
            presentationIdentity={currentPresentationIdentity}
            word={currentWord}
            mode={v2SessionMode}
            contentLanguageCode={currentTrainingLanguage}
            translationTargetLanguageCode={trainingTargets.primary}
            interfaceLanguage={onboardingLang}
            trainingSessionId={trainingSessionId}
            wordInContext={activeExerciseFamily === "word-in-context"}
            sessionChrome={trainingSessionChrome}
            sessionFooter={trainingSessionFooter}
            sessionNotice={trainingSessionNotice}
            authorityRefreshing={sessionAuthorityChecking && sessionAuthorityRefreshing && !navigationBlocked && !acceptedTransitionLoadStalled && !returnedToTraining}
            interactionDisabled={
              dailyLimitReached || navigationBlocked ||
              acceptedTransitionLoadStalled ||
              recoveringQueuedGrade ||
              sessionAuthorityChecking ||
              (trainingTodaySetupEnabled && !trainingSessionId) ||
              returnedToTraining
            }
            focusOnPresentation={isSubsequentSessionCard || Boolean(reservedPresentation)}
            queuedGradeWaiting={recoveringQueuedGrade}
            retryPendingContextGrade={retryPendingContextGrade}
            onPlayResolvedAudio={(url, label) => playAudio(url, label)}
            onOpenDetails={handleShowCurrentWordDetails} onCurrentCardContextChange={handleCurrentCardContextChange}
            reservedPresentation={reservedPresentation}
            preparedWordContext={preparedWordContext}
            onReservedCardAcknowledged={acknowledgeReservedPresentation}
            onReservedCardUnavailable={recoverUnavailableReservedCard}
            onQueueProgressAction={queueProgressAction}
            onProgressActionAccepted={handleV2ProgressActionAccepted}
            onProgressActionStarting={prepareV2ProgressAction}
            onProgressActionPendingChange={
              handlePlatformProgressActionPendingChange
            }
            onTrainingSessionSuperseded={()=>handleTrainingSessionSuperseded(runSelection??undefined)}
            onLoadFailure={(failure) => {
              reportCardLoadFailure(currentWord, failure);
            }}
            onRetryAlternative={() => {
              void retryCardLoadFailure();
            }}
            onExit={trainingPilot.returnToToday}
          />
          </DefinitionLanguage>
        ) : (
          <TrainingSessionSurface
            phase={
              currentWord && !v2SessionMode
                ? "failure"
                : usableCandidatesExhausted
                  ? "failure"
                  : "loading"
            }
            chrome={trainingSessionChrome}
            footer={trainingSessionFooter}
            notice={trainingSessionNotice}
          >
            {currentWord && !v2SessionMode ? (
              <TrainingUnsupportedMode
                interfaceLanguage={onboardingLang}
                onExit={exitUnsupportedTrainingMode}
              />
            ) : usableCandidatesExhausted ? (
              <TrainingUsableCandidatesExhausted wordProgressEnabled={words.fromTopic} wordResult={words.result} ownerId={user.id} sessionId={trainingSessionId}
                interfaceLanguage={onboardingLang}
                pending={trainingPilot.startPending} startFailed={Boolean(startError || trainingLoadError)}
                completedCount={sessionCompletedActions}
                plannedTotal={latchedSessionPlan?.plannedTotal ?? sessionPlannedTotal}
                sessionSize={nextSessionSize} onRestart={restartCompletedSession} returnLabel={words.returnLabel ?? localizedField("trainingSetup", "dailyExerciseBack")[onboardingLang]}
                restartStatus={checkingNextPlan ? "loading" : noNextPlan ? "empty" : undefined}
                onEdit={() => { setOpenTrainingEditor(true); trainingPilot.returnToToday(); }}
                onExit={() => { setOpenTrainingEditor(false); closeTrainingSession(); }}
              />
            ) : (
              <div className="h-full min-h-0" data-testid="training-v2-loading" data-training-renderer="v2" data-training-v2-state="loading">
                <TrainingCardLoadingState title={platformV2Message(onboardingLang, "senseCard.training.loading")} />
              </div>
            )}
          </TrainingSessionSurface>
        )}
          </TrainingSessionFrame>
        )}
        </div>
        {user?.id ? <TrainingExclusionUndoNotice userId={user.id} language={onboardingLang}/> : null}
        <TrainingKnownUndoNotice
          interfaceLanguage={onboardingLang}
          currentPresentationIdentity={currentPresentationIdentity}
          requireTrainingSessionId={trainingTodaySetupEnabled}
        />

        <TrainingDetailsDrawer
          interfaceLanguage={onboardingLang}
          open={detailsOpen}
          onClose={() => {
            setDetailsOpen(false);
            setDetailSelection(null);
            setDetailInitialGroup(null);
          }}
        >
          {entered => detailSelection ? (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <div className="min-h-0 flex-1">
                <TrainingMoreSenseCardV2Session
                  trainingGuard={detailSelection.trainingGuard}
                  currentCard={detailSelection.currentCard}
                  revealActiveMeaning={entered}
                  entryId={detailSelection.entryId}
                  initialGroup={detailInitialGroup ?? undefined}
                  initialReferenceTarget={detailSelection.referenceTarget}
                  headword={detailSelection.headword}
                  contentLanguageCode={
                    detailSelection.contentLanguageCode ??
                    currentTrainingLanguage
                  }
                  translationTargetLanguageCode={translationLang}
                  interfaceLanguage={onboardingLang}
                  userId={user.id}
                  userLists={availableLists.filter(
                    (list) => list.type === "user",
                  )}
                  onListsUpdated={handleListsUpdated}
                  onTrainWord={handleTrainWord}
                />
              </div>
            </div>
          ) : null}
        </TrainingDetailsDrawer>
      </div>
      </BackLayerScope>
      {showHotkeys && (
        <HotkeyDialog
          interfaceLanguage={onboardingLang}
          onClose={() => setShowHotkeys(false)}
        />
      )}
      {practice && practiceDraft && <CollectionPracticeLaunch
        collection={practice} language={onboardingLang}
        alternatives={requestedTopic && <CollectionAlternatives language={onboardingLang} signedIn />}
        collectionValue={practiceDraft.materialMode === "collection" && practiceDraft.listValue.startsWith("user:") &&
          !availableLists.some(list => list.type === "user" && list.ownership !== "received" &&
            `user:${list.id}` === practiceDraft.listValue) ? practiceDraft.listValue : undefined}
        curated={practiceDraft.materialMode === "collection" && practiceDraft.listValue.startsWith("curated:")
          ? {languageCode:practice.language, value:practiceDraft.listValue} : undefined}
        readiness={sessionResumeError || trainingSetupPrerequisites === "error" ? "error"
          : !sessionResumeResolved || trainingSetupPrerequisites !== "ready" || trainingPilot.scenarioLoading ||
            trainingPilot.startPending || navigationBlocked || navigationGuardBlocked ||
            (hasResumableSession && cardPreparationStatus === "pending") ? "waiting" : "ready"}
        available={isTrainingSetupDraftSupported(practiceDraft, trainingPilot.scenarioOptions) &&
          isTrainingSetupMaterialAvailable(practiceDraft, listOptions, dictionaryOptions)}
        onRetryRecovery={() => void trainingPilot.retry()}
        onStart={() => !requestedTopic && "listId" in practice
          ? words.launchPick(practice.listId, () => startTopic(practiceDraft, practice.title))
          : startTopic(practiceDraft, practice.title)}
        onStarted={() => {
          if (requestedTopic) finishEntry("started");
          setPracticeRequest(undefined);
          setOpenTrainingEditor(false);
          onRequestDestination("training");
        }}
        onClose={() => { if (requestedTopic) finishEntry("dismissed"); setPracticeRequest(undefined); }}
      />}
      <PickSavingContext.Provider value={{
        account: trainingSetups, draftFor: pickDraft,
        blocked: destination !== "library" || navigationBlocked || navigationGuardBlocked || !sessionResumeResolved || trainingPilot.startPending,
        onOpen: trainingId => {
          // Save changes the highlighted setup only. Start owns the queue switch.
          setMaterialSetupIntent(null);
          setSavedTrainingEditIntent(null);
          setOpenTrainingEditor(false);
          setSavedPickIntent({ userId:user.id, trainingId });
          returnToToday();
          onRequestDestination("training");
        },
      }}>
      <BackLayerScope enabled={!gamesActive && destination === "library"}>
      <LibraryDestination
        key={currentTrainingLanguage}
        listsPending={!listHydrated || hydratedLanguage !== currentTrainingLanguage}
        retainedTab={libraryTab}
        collectionIds={collectionIds}
        catalogRequest={catalogRequest}
        canPracticeFeatured={canPracticeFeatured}
        onPracticeFeatured={trainingTodaySetupEnabled ? collection => {
          if (navigationBlocked || navigationGuardBlocked || trainingPilot.startPending) return;
          setPracticeRequest(current => current ?? {owner:user.id, collection});
        } : undefined}
        activeTrainingEntryId={specializedSessionId
          ? lastPresentedEntry.current?.userId === user.id && lastPresentedEntry.current.sessionId === specializedSessionId
            ? lastPresentedEntry.current.entryId : null
          : trainingSessionId ? currentWord?.id ?? null : null}
        premiumOfferOpen={premiumOpen && (premiumEntry === "assistant" || premiumEntry === "dictation")}
        onExplorePremium={assistantUpgradeAvailable ? (opener, feature) => {
          premiumOpener.current = opener ?? null;
          setPremiumEntry(feature === "dictation" ? "dictation" : "assistant");
        } : undefined}
        onTrainSelection={selection => {
          if (navigationBlocked || navigationGuardBlocked || trainingPilot.startPending) return;
          if (!selection.start || !trainingTodaySetupEnabled || selection.languageCode !== currentTrainingLanguage) {
            openMaterialSetup(selection);
            return;
          }
          const {title} = selection.start;
          setPracticeRequest(current => current ?? { owner: user.id, collection: {
            title, language: selection.languageCode, material: selection.material,
          } });
        }}
        invitationCode={invitationCode}
        onInvitationConsumed={onInvitationConsumed}
        onboardingSearch={onboardingSearch}
        meaningIntent={historyMeaningIntent}
        open={visibleDestination === "library"}
        userId={user.id}
        language={currentTrainingLanguage}
        translationLang={translationLang}
        interfaceLanguage={onboardingLang}
        lists={readableLists}
        activeList={activeList ?? null}
        onReloadLists={handleListsUpdated}
        trainingNotice={dailyLimitReached ? localizedField("trainingSetup", "dailyExerciseLimit")[onboardingLang] : undefined}
        onTrainWord={(wordId) => {
          void handleTrainWord(wordId).then(started => {
            if (started) onRequestDestination("training");
          });
        }}
      />
      </BackLayerScope>
      </PickSavingContext.Provider>
      <BackLayerScope enabled={!gamesActive && destination === "statistics"}>
      <StatisticsDestination
        map={words.map}
        userId={user.id}
        languageCode={currentTrainingLanguage}
        open={visibleDestination === "statistics"}
        interfaceLanguage={onboardingLang}
        stats={stats}
        onStartTraining={() => onRequestDestination("training")}
        onPractiseMaterial={(languageCode, material) => {
          openMaterialSetup({
            languageCode,
            material: material.kind === "all" ? { materialMode: "all-dictionaries" }
              : material.kind === "dictionary" ? { materialMode: "selected-dictionaries", dictionaryIds: [material.id!] }
              : { materialMode: "collection", listValue: `${material.listType}:${material.id}` },
          });
        }}
        onHistory={openTrainingHistory}
      />
      </BackLayerScope>
      <TrainingHistoryDestination
        languageCode={currentTrainingLanguage}
        onOpenMeaning={item=>{setHistoryMeaningIntent({ownerId:user.id,key:crypto.randomUUID(),entryId:item.entryId,headword:item.headword,contentLanguageCode:item.contentLanguageCode ?? currentTrainingLanguage});onRequestDestination("library");}}
        open={!gamesActive && destination === TRAINING_HISTORY_DESTINATION}
        userId={user.id}
        interfaceLanguage={onboardingLang}
        onReturnToTraining={
          onReturnFromHistory ?? (() => onRequestDestination("training"))
        }
      />
      <BackLayerScope enabled={!gamesActive && settingsActive}>
      <SettingsDestination
        key={`settings-${billingDestination}-${onboardingNavigation}`}
        initialSection={billingDestination ? "billing" : onboardingSection}
        premiumOfferOpen={premiumEntry === "settings"}
        onExplorePremium={commercialEnabled ? opener => {
          premiumOpener.current = opener;
          setPremiumEntry("settings");
        } : undefined}
        onboarding={{title:tourCopy[onboardingLang].tourName,content:<OnboardingSettings collections={process.env.NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED==='true'} sharing={process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true'} onRestart={start => setRestartWizard({start,language:onboardingLang})}/>}}
        onExit={onExitSettings ?? (() => onRequestDestination("training"))}
        open={!gamesActive && settingsActive}
        interfaceLanguage={onboardingLang}
        themePreference={themePreference}
        secondaryTranslationLanguage={secondaryTranslationLang}
        onSecondaryTranslationLanguageChange={setSecondaryTranslationLang}
        translationLanguage={translationLang}
        onThemeChange={setTheme}
        onInterfaceLanguageChange={saveOnboardingLanguageChoice}
          languageSaving={languageSaving} retryLanguageSave={retryLanguageSave}
        onTranslationLanguageChange={setTranslationLang}
        onSectionChange={section => {
          if (section !== "feedback") setFeedbackDraft(undefined);
        }}
        feedbackOrigin={feedbackOrigin.current}
        feedbackDraft={feedbackDraft?.userId === user.id ? feedbackDraft : undefined}
        onCancelFeedback={() => {
          if (!feedbackDraft || feedbackDraft.userId !== user.id) return;
          setFeedbackDraft(undefined);
          onRequestDestination(feedbackDraft.origin);
        }}
        userEmail={user.email ?? ""}
        userId={user.id}
        onSignOut={handleSignOut}
      />
      </BackLayerScope>
    </AppFrame>
    </WordGamesContext.Provider>
    </AssistantLauncherContext.Provider>
    </AssistantShortcutContext.Provider>
    {premiumOpen && <PremiumOffer language={onboardingLang} entry={premiumEntry} onDismiss={() => {
      if (premiumEntry === "onboarding") pauseOnboarding();
      setPremiumEntry(null);
    }} />}
    </AppReleaseContext.Provider>
    </TrainingMediaPinsProvider>
    </TrainingShortcutContext.Provider>
    </TrainingStartupGate>
      {guestRegistration && <GuestRegistrationTour
        offer={Boolean(offerPending && entry && entryReady && sessionResumeResolved && trainingStartupVisible &&
          showsTrainingOverview && !openTrainingEditor && !navigationBlocked && !navigationGuardBlocked &&
          !premiumOpen && !gamesActive && !restartWizard && !assistantOpen)}
        exhausted={dailyLimitReached}
        onChoose={choice => {
          dismissGuestRegistration(user.id);
          setGuestChoice(choice);
          if (choice === "continue") setLaunchEntry(true);
        }}
      />}
      {restartWizard && <LearningLanguageWelcome language={restartWizard.language}
        options={(accountMaterial?.catalog ?? []).filter(item => item.dictionaryCount > 0)
          .map(({code}) => ({code, paused:false}))}
        initialLearning={language} initialTranslation={translationLang ?? "en"}
        onRetry={() => accountMaterial?.reload()} onCancel={() => setRestartWizard(null)}
        onInterfaceLanguageChange={async code => { await ensureInterfaceLanguage(code); setRestartWizard(current => current ? {...current,language:code} : null); }}
        onConfirm={async (codes, _added, setup) => {
          const snapshot=accountMaterial?.snapshot;
          if (!snapshot || accountMaterial?.status !== "ready") throw new Error("material_unavailable");
          const document=selectMaterialLanguageForRestart(snapshot.document,accountMaterial.catalog,codes[0]);
          const {data,error}=await supabase.rpc("restart_language_setup_v1", {p_expected_revision:snapshot.revision,
            p_document:document,p_language:codes[0],p_translation:setup.translation,p_interface:restartWizard.language});
          if (error || data !== "saved") { accountMaterial.reload(); throw new Error("language_setup_failed"); }
          setOnboardingLanguageChoice(restartWizard.language);
          setTranslationLang(setup.translation,{persist:false});
          if (codes[0] !== setupTrainingLanguage) trainingLanguageManuallyChangedRef.current = true;
          setLanguage(codes[0],{persist:false});
          if (codes[0] !== setupTrainingLanguage) {
            if (!sessionResumeResolved || runSelection || hasResumableSession ||
                trainingPilot.surface === "session" || navigationBlocked || navigationGuardBlocked) {
              setDeferredReplayLanguage(codes[0]);
            } else {
              handleTrainingLanguageChange(codes[0]);
            }
          } else {
            setDeferredReplayLanguage(null);
          }
          accountMaterial.reload();
          const start=restartWizard.start;
          setRestartWizard(null);
          if (setup.startTour) start();
        }} />}
      {languageChoices && firstRunAvailable && (!continuation || entry) && (
        <LearningLanguageWelcome language={onboardingLang} options={languageChoices}
          availableLearning={(accountMaterial?.catalog ?? []).filter(item => item.dictionaryCount > 0)
            .map(({code}) => ({code, paused:false}))}
          initialLearning={entry?.language} translationOnly={Boolean(entry)} onRetry={() => {
            learnerConfiguration.retry();
            accountMaterial?.reload();
          }}
          onInterfaceLanguageChange={saveOnboardingLanguageChoice}
          initialTranslation={entry
            ? systemSuggestedTranslationLanguage(typeof navigator === "undefined" ? [] : navigator.languages.length ? navigator.languages : [navigator.language], entry.language) ?? ""
            : systemTranslationLanguage(typeof navigator === "undefined" ? null : navigator.language)}
          languageSaving={languageSaving} retryLanguageSave={retryLanguageSave}
          onConfirm={async (codes, addedCodes, setup) => {
            const primary = codes[0];
            const confirmation = { owner: user.id, code: primary };
            setLanguageConfirmation({ ...confirmation, status: "saving" });
            let saved = false;
            try {
              saved = await learnerConfiguration.confirmLanguages(codes, addedCodes, setup);
              if (!saved) return;
              setChosenTrainingLanguage({ owner: user.id, code: primary });
              announceStarterLanguageSelection(user.id);
              if (primary !== setupTrainingLanguage) applyTrainingLanguageChange(primary);
              setTranslationLang(setup.translation, { persist: false });
              setLanguage(primary, { persist: false });
              if (!setup.startTour) markOnboardingCompleted();
              else setFirstRunGuide(true);
              setLanguageConfirmation(setup.startTour && firstRunMaterialState(accountMaterial, primary) !== "available"
                ? { ...confirmation, status: "welcoming" } : undefined);
            } finally {
              if (!saved) setLanguageConfirmation(undefined);
              accountMaterial?.reload();
            }
          }} />
      )}
      {firstRunConfirmation?.status === "welcoming" && (
        <FirstRunWelcome language={onboardingLang} material={firstRunMaterialState(accountMaterial, firstRunConfirmation.code)}
          onRetry={() => accountMaterial?.reload()} onManageLanguages={() => {
            setLanguageConfirmation(undefined);
            openLearningLanguages();
          }} onContinue={nextDestination => {
            setLanguageConfirmation(undefined);
            onRequestDestination(nextDestination);
          }} />
      )}
    </CardTranslationLanguagesProvider>
    </CollectionSelectionContext.Provider>
    </OnboardingProvider>
  );
}
