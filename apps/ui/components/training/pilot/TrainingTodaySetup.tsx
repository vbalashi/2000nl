"use client";
import { cardTranslationLanguages } from "@/lib/translation/cardTranslationLanguages";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { isStarterPendingForLanguage } from "@/lib/training/setups/model";
import { announceStarterLanguageSelection } from "@/lib/training/setups/starterSelection";
import { languageAutonym } from "@/lib/languages/languageDisplayName";
import { getInterfaceCatalog, localizedField, localizedSection } from "@/lib/i18n/catalog";

import {useTrainingEditorMaterial} from "./useTrainingEditorMaterial";
import {useTrainingSourceReferences} from '@/components/library/sharing/useTrainingSourceReferences';
import {useAccountMaterial} from "@/components/practice/material/AccountMaterialProvider";
import {useTrainingAvailability} from "@/lib/training/availability/useTrainingAvailability";
import { DelayedReadNotice } from "@/components/system/DelayedReadNotice";
import { useNewTrainingMaterial } from "@/components/practice/material/useNewTrainingMaterial";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type {
  CardFilter,
  DetailedStats,
  DutchNounArticle,
  DutchTrainingPartOfSpeech,
  TrainingDateWindow,
  TrainingExerciseFamily,
  TrainingMode,
  TrainingSessionSize,
} from "@/lib/types";
import { TrainingSetupEmptyState } from "./TrainingSetupEmptyState";
import { StartupRecovery } from "./StartupRecovery";
import { StartupStatus } from "./StartupStatus";
import { mixStepSelection } from "./TrainingMixPicker";
import { useAccountTrainingSetups } from "@/lib/training/setups/useAccountTrainingSetups";
import {readLastSelectedTraining, resolveHighlightedTraining, writeLastSelectedTraining} from "@/lib/training/setups/lastSelected";
import {hasUnsavedTrainingChanges} from "@/lib/training/setups/unsavedChanges";
import type { SavedTraining } from "@/lib/training/setups/model";
import { getUiMessages } from "@/lib/uiMessages";
import {TrainingScreenTransition} from "./TrainingScreenTransition";
import {ApprovedTrainingBuilder} from "./ApprovedTrainingBuilder";
import {AccountTrainingOverview, type OwnedTrainingOverviewSession} from "./AccountTrainingOverview";

export type TrainingPilotStatus =
  "ready" | "preparing" | "loading" | "empty" | "error" | "first-use";

import type { TrainingSetupDraft } from "@/lib/training/setups/types";
export type { TrainingSetupDraft } from "@/lib/training/setups/types";

export const DEFAULT_SESSION_SIZE: TrainingSessionSize = defaultSessionLength;
/** A material selection from another screen. Opens the builder without starting a run. */
export type TrainingMaterialIntent = {
  key: number;
  userId: string;
  languageCode: string;
  material: Pick<TrainingSetupDraft, "materialMode"> & Partial<Pick<TrainingSetupDraft, "listValue" | "dictionaryIds" | "vocabulary" | "librarySelection" | "partOfSpeech" | "nounArticles" | "dateWindow" | "sourceValue" | "daysAgo">>;
};

export type {TrainingSetupOption} from "@/lib/training/setups/availability";
import type {TrainingSetupOption} from "@/lib/training/setups/availability";

export {isTrainingSetupDraftSupported, isTrainingSetupMaterialAvailable} from "@/lib/training/setups/availability";
import {isTrainingSetupPaused, isTrainingSetupDraftSupported, isTrainingSetupMaterialAvailable} from "@/lib/training/setups/availability";

const defaultModesForScenario = (scenario: TrainingSetupOption) => {
  const modes = scenario.modes ?? [];
  if (scenario.value === "idiom" && modes.includes("word-to-definition")) {
    return ["word-to-definition"] satisfies TrainingMode[];
  }
  if (
    scenario.value === "understanding" &&
    modes.includes("word-to-definition")
  ) {
    return ["word-to-definition"] satisfies TrainingMode[];
  }
  return modes;
};

const familyForDraft = (draft: Pick<TrainingSetupDraft, "family">): TrainingExerciseFamily =>
  draft.family ?? "meaning";

export type SavedTrainingEditIntent = { userId: string; trainingId: string };
type TrainingSelectionAction = "edit" | "edit-session" | "load" | "launch";

type Props = {
  wordProgress?: React.ReactNode;
  pauseOverviewReads?: boolean;
  onBrowseEditorial?: (listId?: string, languageCode?: string) => void;
  onBrowseCollection?: React.ComponentProps<typeof AccountTrainingOverview>["onBrowseCollection"];
  onBrowseLabel?: React.ComponentProps<typeof AccountTrainingOverview>["onBrowseLabel"];
  assistantFacts?: React.MutableRefObject<import("@/lib/platform/personalCardAssistantContract").TrainingScreenFacts | null>;
  emptyTraining?:{trainingId:string;message:string;canReviewAhead?:boolean;draftKey?:string};
  userId?: string;
  trainingLanguageCode?: string;
  chosenTrainingLanguage?: string;
  trainingLanguageOptions?: TrainingSetupOption[];
  trainingLanguageLoading?: boolean;
  onTrainingLanguageChange?: (language: string) => void;
  onManageLanguages?: () => void;
  onOpenLibrary?: () => void;
  interfaceLanguage: OnboardingLanguage;
  translationTargetLanguageCode?: string | null;
  secondaryTranslationTargetLanguageCode?: string | null;
  status: TrainingPilotStatus;
  startError?: string | null;
  initialDraft: TrainingSetupDraft;
  onStartupReady?: () => void;
  onEditorVisibilityChange?: (open:boolean) => void;
  startupPresentationManaged?: boolean;
  initialView?: "today" | "setup";
  stats: DetailedStats;
  scenarios: TrainingSetupOption[];
  lists: TrainingSetupOption[];
  dictionaries?: TrainingSetupOption[];
  dictionariesLoading?: boolean;
  sources: TrainingSetupOption[];
  startPending?: boolean;
  scenarioLoading?: boolean;
  statsStatus?: "pending" | "ready" | "error";
  sessionResumeStatus?: "pending" | "ready" | "error";
  cardPreparationStatus?: "idle" | "pending" | "ready" | "error" | "empty";
  startBlocked?: boolean;
  dailyLimitReached?: boolean;
  continueDisabled?: boolean;
  onRetryStats?: () => void;
  onRetryResume?: () => void;
  onRetryCard?: () => void;
  /** A saved local queue was superseded by a deliberate start elsewhere. */
  replacementWarning?: boolean;
  hasOwnedSession?: boolean;
  activeSessionLabel?: string;
  ownedSession?: OwnedTrainingOverviewSession;
  onContinue: () => void;
  onLoadTraining?: (training: SavedTraining, options?: { recalculate: boolean }) => void;
  materialIntent?: TrainingMaterialIntent | null;
  savedPickIntent?: {userId:string; trainingId:string};
  onSavedPickConsumed?: () => void;
  savedTrainingEditIntent?: SavedTrainingEditIntent | null;
  onSavedTrainingEditIntentConsumed?: (intent: SavedTrainingEditIntent) => void;
  onMaterialIntentConsumed?: () => void;
  onStart: (
    draft: TrainingSetupDraft,
    sessionName?: string,
    options?:import("./useTrainingPilotController").TrainingStartOptions,
  ) => boolean | void | Promise<boolean | void>;
  onRetry: () => void;
};

const copy = localizedSection("trainingSetup") satisfies Record<OnboardingLanguage, Record<string, unknown>>;

export function TrainingTodaySetup(props: Props) {
  const account = useAccountTrainingSetups(props.userId);
  return <AccountTrainingTodaySetup {...props} account={account} />;
}

export function AccountTrainingTodaySetup({
  account,
  wordProgress, pauseOverviewReads = false, onBrowseEditorial, onBrowseLabel, onBrowseCollection,
  userId,
  emptyTraining,
  assistantFacts,
  trainingLanguageCode: actualTrainingLanguage,
  chosenTrainingLanguage,
  trainingLanguageOptions: readableLanguageOptions = [{ value: "nl", label: languageAutonym("nl") }],
  trainingLanguageLoading = false,
  onTrainingLanguageChange,
  onManageLanguages,
  onOpenLibrary,
  interfaceLanguage,
  translationTargetLanguageCode: primary,
  secondaryTranslationTargetLanguageCode: secondary,
  status,
  startError,
  initialDraft,
  initialView = "today",
  onEditorVisibilityChange,
  onStartupReady,
  startupPresentationManaged = false,
  stats,
  scenarios,
  lists: readableLists,
  dictionaries: readableDictionaries = [],
  dictionariesLoading = false,
  sources,
  startPending = false,
  scenarioLoading = false,
  statsStatus = "ready",
  sessionResumeStatus = "ready",
  cardPreparationStatus = "ready",
  startBlocked: externalStartBlocked = false,
  dailyLimitReached = false,
  continueDisabled = false,
  onRetryStats,
  onRetryResume,
  onRetryCard,
  replacementWarning = false,
  hasOwnedSession = true,
  activeSessionLabel,
  ownedSession,
  onContinue,
  onLoadTraining,
  materialIntent = null,
  savedPickIntent, onSavedPickConsumed,
  savedTrainingEditIntent = null,
  onSavedTrainingEditIntentConsumed,
  onMaterialIntentConsumed,
  onStart,
  onRetry,
}: Props & { account: ReturnType<typeof useAccountTrainingSetups> }) {
  const [highlighted, setHighlighted] = useState<{ownerId:string|undefined;id:string|null; pausedId?:string}>(()=>({ownerId:userId,id:readLastSelectedTraining(userId, actualTrainingLanguage)}));
  const pausedId = hasOwnedSession ? ownedSession?.id : undefined;
  // Only an explicit selection made during this run can take precedence over Continue.
  const preview = pausedId && highlighted.ownerId === userId && highlighted.pausedId === pausedId
    && highlighted.id !== ownedSession?.trainingId
    ? account.snapshot.document.trainings.find(training => training.id === highlighted.id) : undefined;
  const [editorLanguage,setEditorLanguage]=useState<{owner:string|undefined;code:string}|null>(null);
  const trainingLanguageCode = (editorLanguage?.owner === userId ? editorLanguage?.code : undefined)
    ?? preview?.languageCode ?? (pausedId ? ownedSession?.languageCode : undefined) ?? actualTrainingLanguage;
  // A paused run keeps its own language until the previewed recipe actually starts.
  const translationTargetLanguageCode = primary === undefined ? undefined
    : cardTranslationLanguages(trainingLanguageCode, primary, secondary).primary;
  const foreignLanguage=Boolean(trainingLanguageCode&&trainingLanguageCode!==actualTrainingLanguage);
  const [queuedLanguageStart,setQueuedLanguageStart]=useState<{owner:string|undefined;pausedId?:string;language:string;draft:TrainingSetupDraft;name?:string;options?:import("./useTrainingPilotController").TrainingStartOptions}|null>(null);
  const editorCatalog=useTrainingEditorMaterial(userId,foreignLanguage?trainingLanguageCode??null:null, interfaceLanguage);
  const catalogLists = foreignLanguage ? editorCatalog.lists : readableLists;
  const selectedMaterial = useNewTrainingMaterial({
    languageCode: trainingLanguageCode, interfaceLanguage,
    languages: readableLanguageOptions, lists: catalogLists, dictionaries:foreignLanguage?editorCatalog.dictionaries:readableDictionaries,
  });
  const material={...selectedMaterial,reload:()=>{selectedMaterial.reload?.();if(foreignLanguage)editorCatalog.reload();},status:selectedMaterial.status!=="ready"?selectedMaterial.status:foreignLanguage?editorCatalog.status:selectedMaterial.status};
  const {languages: trainingLanguageOptions, lists, dictionaries} = material;

  const materialCopy = getUiMessages(interfaceLanguage).materialPreferences;
  const materialNotice = material.status === "ready"
    ? !material.currentLanguageAllowed ? <p role="status">{copy[interfaceLanguage].materialUnavailable}</p> : null
    : material.status === "error" ? <p role="alert">
      {materialCopy.loadError}
      <button type="button" onClick={material.reload}>{materialCopy.retry}</button>
    </p> : <span className="sr-only" role="status">{materialCopy.loading}</span>;
  const t = copy[interfaceLanguage];
  const [editorSection,setEditorSection]=useState<"session"|undefined>();
  const [screen, setScreen] = useState<"today" | "setup">(initialView);
  useLayoutEffect(()=>{
    onEditorVisibilityChange?.(screen === "setup");
    return ()=>onEditorVisibilityChange?.(false);
  },[screen,onEditorVisibilityChange]);
  const [failedStart, setFailedStart] = useState<{
    draft: TrainingSetupDraft;
    sessionName?: string;
    scopeLabel: string;
    options?: import("./useTrainingPilotController").TrainingStartOptions;
    ownerId?: string;
    languageCode?: string;
  } | null>(null);
  const { preferences: { defaultSessionSize } } = useTrainingInteractions();
  const [draft, setDraft] = useState({
    ...initialDraft,
    sessionSize: initialDraft.sessionSize ?? DEFAULT_SESSION_SIZE,
  });
  // The last Words selection belongs to this editor draft, never to the
  // one-direction Translation recipe we save or send to Start.
  const draftWordModes = useRef<TrainingMode[] | undefined>(undefined);
  const replaceDraft = useCallback((next: React.SetStateAction<typeof draft>) => {
    draftWordModes.current = undefined;
    setDraft(next);
  }, []);
  // Report actionable readiness, including errors; never hide recovery behind startup.
  const startupSettled = status !== "preparing" && status !== "loading" &&
    (status !== "ready" || (material.status !== "loading" && account.status !== "loading"));
  useEffect(() => { if (startupSettled) onStartupReady?.(); }, [startupSettled, status, material.status, account.status, onStartupReady]);
  const accountCopy = getUiMessages(interfaceLanguage).accountTrainingSetups;
  const presets = account.snapshot.document.trainings.filter(item => item.languageCode === trainingLanguageCode);
  const collectionValue=(recipe:TrainingSetupDraft)=>!recipe.materialMode||recipe.materialMode==='collection'?recipe.listValue:'';
  const collectionReferences=useTrainingSourceReferences([collectionValue(draft),collectionValue(initialDraft),...presets.map(item=>collectionValue(item.draft))]);
  const canSaveAccount = Boolean(userId && trainingLanguageCode);
  const highlightedOptions = presets;
  const selectedTrainingId = preview?.id ?? resolveHighlightedTraining(highlightedOptions,
    highlighted.ownerId === userId ? highlighted.id : readLastSelectedTraining(userId, actualTrainingLanguage), account.snapshot.document.mainTrainingId);
  useEffect(() => {
    if (userId && account.status === "ready" && chosenTrainingLanguage &&
        chosenTrainingLanguage === trainingLanguageCode && selectedTrainingId) {
      writeLastSelectedTraining(userId, selectedTrainingId, trainingLanguageCode);
    }
  }, [userId, account.status, chosenTrainingLanguage, trainingLanguageCode, selectedTrainingId]);
  const selectedTraining = account.snapshot.document.trainings.find(training=>training.id===selectedTrainingId);
  const currentRecipe=screen==='today'?selectedTraining?.draft??initialDraft:draft;
  const currentReferenceOption=lists.find(row=>row.value===currentRecipe.listValue);
  const currentReferenceMissing=collectionValue(currentRecipe).startsWith('user:')&&(!currentReferenceOption||currentReferenceOption.ownership==='received'||currentReferenceOption.disabled);
  const sourceReferenceBlocked=currentReferenceMissing&&collectionReferences.status!=='ready';
  const startBlocked=externalStartBlocked||material.status!=='ready'||sourceReferenceBlocked;
  const sourceReferenceNotice=sourceReferenceBlocked?<p className={collectionReferences.status==="error" ? undefined : "sr-only"} role={collectionReferences.status==='error'?'alert':'status'}>{collectionReferences.status==='error'?(localizedField("trainingSetup", "collectionError"))[interfaceLanguage]:t.loading}{collectionReferences.status==='error'&&<button type="button" onClick={()=>void collectionReferences.refresh()}>{(localizedField("trainingSetup", "retry"))[interfaceLanguage]}</button>}</p>:null;
  const failedStartContextMatches = Boolean(failedStart &&
    failedStart.ownerId === userId && failedStart.languageCode === trainingLanguageCode);
  useEffect(() => {
    if (failedStart && !failedStartContextMatches) setFailedStart(null);
  }, [failedStart, failedStartContextMatches]);
  const [pendingLanguage, setPendingLanguage] = useState<string | null>(null);
  const accountMaterial = useAccountMaterial();
  const availabilityRecipe = screen === "setup" ? {languageCode:trainingLanguageCode??"nl",draft} : selectedTraining ?? {languageCode:trainingLanguageCode??"nl",draft:initialDraft};
  const availabilityResult = useTrainingAvailability({ownerId:userId??null,recipe:availabilityRecipe,
    enabled:!pauseOverviewReads && !startPending && !queuedLanguageStart && !sourceReferenceBlocked && account.status === "ready" && material.status === "ready" &&
      Boolean(availabilityRecipe && availabilityRecipe.languageCode === trainingLanguageCode && !pendingLanguage && !isTrainingSetupPaused(availabilityRecipe.draft) && isTrainingSetupMaterialAvailable(availabilityRecipe.draft,lists,dictionaries)),
    debounceMs:screen === "setup"?250:0,
    // Recipe identity already tracks saved setup changes; renames and main-selection
    // writes do not change the candidate pool. Material and learning revisions do.
    refresh:JSON.stringify([accountMaterial?.snapshot?.revision,ownedSession?.id,ownedSession?.completed,stats.reviewCardsDone,stats.newCardsToday,translationTargetLanguageCode])});
  const availability = availabilityRecipe && availabilityResult.status !== "idle" &&
    !(availabilityResult.status === "ready" && availabilityResult.refreshFailed) ? {trainingId:selectedTrainingId??"current-setup",status:availabilityResult.status === "ready"?"ready" as const:availabilityResult.status === "error"?"error" as const:"loading" as const,
    totalMeanings:availabilityResult.status === "ready"?availabilityResult.value.totalMeanings:undefined,
    totalCards:availabilityResult.status === "ready"?availabilityResult.value.totalCards:undefined,
    dueToday:availabilityResult.status === "ready"?availabilityResult.value.dueToday:null,
    totalReviews:availabilityResult.status === "ready"?availabilityResult.value.totalReviews:null,
    stillNew:availabilityResult.status === "ready"?availabilityResult.value.newCards:null} : undefined;
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const editingTraining = presets.find(item => item.id === editingPresetId);
  const [trainingName, setTrainingName] = useState<string|null>(null);
  const [presetMessage, setPresetMessage] = useState("");
  const [selectedIntent, setSelectedIntent] = useState<{id:string;userId:string|undefined;language:string;action:TrainingSelectionAction}|null>(null);


  const [overviewRevision, setOverviewRevision] = useState(0);
  useLayoutEffect(() => {
    if (!savedPickIntent) return;
    if (savedPickIntent.userId === userId) {
      const id = savedPickIntent.trainingId;
      setHighlighted({ownerId:userId, id, pausedId});
      // Clear any saved-list search and bring the new cover back into view.
      setOverviewRevision(revision => revision + 1);
      writeLastSelectedTraining(userId, id, actualTrainingLanguage);
      setSelectedIntent(null);
      setEditorLanguage(null);
      setQueuedLanguageStart(null);
      setPendingLanguage(null);
      setFailedStart(null);
      setPresetMessage("");
      setScreen("today");
    }
    onSavedPickConsumed?.();
  }, [savedPickIntent, onSavedPickConsumed, userId, pausedId, actualTrainingLanguage]);
  const editorOwner=useRef(userId);
  useEffect(() => {
    if(editorOwner.current===userId)return;
    editorOwner.current=userId;
    setEditorLanguage(null);setQueuedLanguageStart(null);setEditingPresetId(null);setSelectedIntent(null);setTrainingName(null);setPresetMessage("");setPendingLanguage(null);
    replaceDraft({...initialDraft,sessionSize:initialDraft.sessionSize??DEFAULT_SESSION_SIZE});setScreen("today");
  }, [userId, initialDraft, replaceDraft]);

  useEffect(() => {
    if (pendingLanguage === trainingLanguageCode && !trainingLanguageLoading && !scenarioLoading) {
      replaceDraft(current => ({ ...initialDraft, sessionSize: screen === "setup" ? current.sessionSize : defaultSessionSize, librarySelection:undefined }));
      setEditingPresetId(null);
      setPresetMessage("");
      setPendingLanguage(null);
    }
  }, [pendingLanguage, trainingLanguageCode, trainingLanguageLoading, scenarioLoading, initialDraft, defaultSessionSize, screen, replaceDraft]);

  useEffect(() => {
    // While an explicit handoff is pending, its draft takes priority over background defaults.
    if (screen === "today" && !materialIntent) {
      replaceDraft({
        ...initialDraft,
        sessionSize: initialDraft.sessionSize ?? DEFAULT_SESSION_SIZE,
      });
    }
  }, [initialDraft, materialIntent, screen, replaceDraft]);

  useEffect(() => {
    if (replacementWarning) setScreen("setup");
  }, [replacementWarning]);

  useEffect(() => {
    if (screen !== "setup" || scenarioLoading || scenarios.length === 0 || isTrainingSetupPaused(draft)) return;
    const selectedScenario = scenarios.find(
      (option) => option.value === draft.scenarioId,
    );
    if (selectedScenario && isTrainingSetupDraftSupported(draft, scenarios))
      return;
    const nextScenario =
      scenarios.find((option) => option.value === (familyForDraft(draft) === "idiom" ? "idiom" : familyForDraft(draft) === "sentence" ? "sentences" : "understanding")) ??
      scenarios.find((option) => option.value === "understanding") ??
      selectedScenario ??
      scenarios[0];
    setDraft((current) => ({
      ...current,
      scenarioId: nextScenario.value,
      modes: defaultModesForScenario(nextScenario),
    }));
  }, [draft, scenarioLoading, scenarios, screen]);

  const draftScenarioSupported = isTrainingSetupDraftSupported(
    draft,
    scenarios,
  );
  const draftMaterialAvailable = isTrainingSetupMaterialAvailable(draft, lists, dictionaries);

  const activeFamily = familyForDraft(draft);
  const selectedScenario = scenarios.find((option) => option.value === draft.scenarioId);
  // A Pick may still be readable in the Library but disabled for new training.
  // Keep its name without admitting it to the selectable list.
  const readablePick = collectionValue(draft).startsWith("curated:")
    ? catalogLists.find(option => option.value === draft.listValue) : undefined;
  const selectedList = draft.librarySelection?.labelName ?? (draft.materialMode === "all-dictionaries"
    ? t.allDictionaries
    : draft.materialMode === "selected-dictionaries"
      ? dictionariesLoading ? undefined : (draft.dictionaryIds ?? [])
          .map((id) => dictionaries.find((source) => source.value === id)?.label)
          .filter(Boolean)
          .join(", ") || t.materialUnavailable
      : readablePick?.label ?? lists.find((option) => option.value === draft.listValue)?.label);
  const unsavedChanges = hasUnsavedTrainingChanges(editingTraining, {
    name: trainingName ?? selectedList ?? "", languageCode: pendingLanguage ?? trainingLanguageCode ?? "nl", draft,
  });
  const draftOpen = screen === "setup" && (!editingTraining || unsavedChanges);
  const selectTraining = useCallback((training: SavedTraining, action: TrainingSelectionAction) => {
    if (action === "load" || action === "launch") {
      setHighlighted({ownerId:userId,id:training.id,pausedId});
      writeLastSelectedTraining(userId,training.id,training.languageCode);
    }
    if (action === "load") {
      setQueuedLanguageStart(null);
      setFailedStart(null);
      setPresetMessage("");
      if (pausedId) {
        // Loading a different scope would discard the running queue. Preview its catalog locally.
        setEditorLanguage(null);
        setSelectedIntent(null);
        return;
      }
    }
    setSelectedIntent({id:training.id,userId,language:training.languageCode,action});
    if (training.languageCode !== trainingLanguageCode) {
      if ((editorLanguage?.owner === userId && editorLanguage) ||
          (hasOwnedSession && ownedSession && (action === "edit" || action === "edit-session"))) {
        setEditorLanguage({owner:userId,code:training.languageCode});
      }
      else onTrainingLanguageChange?.(training.languageCode);
    }
  }, [userId, trainingLanguageCode, editorLanguage, onTrainingLanguageChange, hasOwnedSession, ownedSession, pausedId]);

  const reloadTrainingSetups = account.reload;
  const trainingEditCopy = getInterfaceCatalog(interfaceLanguage).features.personalAssistant;
  // Reload updates the parent and can recreate its language callbacks.
  // Keep the request tied to the edit intent and use the latest committed options.
  const editActions = useRef({selectTraining, readableLanguageOptions});
  useLayoutEffect(() => {
    editActions.current = {selectTraining, readableLanguageOptions};
  }, [selectTraining, readableLanguageOptions]);
  useEffect(() => {
    if (!savedTrainingEditIntent) return;
    const finish = () => onSavedTrainingEditIntentConsumed?.(savedTrainingEditIntent);
    if (savedTrainingEditIntent.userId !== userId) { finish(); return; }
    if (account.pending || trainingLanguageLoading) return;
    if (draftOpen) { setPresetMessage(trainingEditCopy.trainingEditDraftOpen); finish(); return; }
    const controller = new AbortController();
    void reloadTrainingSetups(controller.signal).then(snapshot => {
      if (controller.signal.aborted) return;
      if (!snapshot) {
        setPresetMessage(accountCopy.loadFailed);
      } else {
        const training = snapshot.document.trainings.find(item => item.id === savedTrainingEditIntent.trainingId);
        if (!training) setPresetMessage(trainingEditCopy.trainingEditNoMatches);
        else if (!editActions.current.readableLanguageOptions.some(option => option.value === training.languageCode)) setPresetMessage(t.materialUnavailable);
        else editActions.current.selectTraining(training, "edit");
      }
      finish();
    });
    return () => controller.abort();
  }, [savedTrainingEditIntent, onSavedTrainingEditIntentConsumed, userId, account.pending, trainingLanguageLoading,
    draftOpen, reloadTrainingSetups, trainingEditCopy, accountCopy.loadFailed, t.materialUnavailable]);

  const openSetup = (size: TrainingSessionSize = defaultSessionSize) => {
    setEditorSection(undefined);
    setSelectedIntent(null);
    setTrainingName(null);
    setEditingPresetId(null);
    setPresetMessage("");
    replaceDraft({
      ...initialDraft,
      sessionSize: size,
    });
    setScreen("setup");
  };

  const savePreset = async (copyName?: string) => {
    if (!canSaveAccount || !trainingLanguageCode || account.status !== "ready" || account.pending || !draftScenarioSupported || !draftMaterialAvailable || trainingLanguageLoading || pendingLanguage) return false;
    const preset: SavedTraining = {
      id: copyName !== undefined ? crypto.randomUUID() : editingPresetId ?? crypto.randomUUID(),
      name: (copyName?.trim() || (trainingName?.trim() || selectedList || getUiMessages(interfaceLanguage).builder.customTraining)).slice(0, 160),
      languageCode: trainingLanguageCode,
      draft,
    };
    const result = await account.save(preset, copyName !== undefined || editingPresetId === null);
    if (result === "unavailable") return false;
    if (result === "saved") {
      setEditingPresetId(preset.id);
      setTrainingName(preset.name);
      setPresetMessage("");

    } else {
      setPresetMessage(result === "conflict" ? accountCopy.conflict : accountCopy.saveFailed);
    }
    return result === "saved";
  };

  const accountAction = async (action: () => Promise<string>) => {
    const result = await action();
    if (result === "unavailable") return false;
    setPresetMessage(result === "saved" ? "" : result === "conflict" ? accountCopy.conflict : accountCopy.saveFailed);
    return result === "saved";
  };

  const requestStart = useCallback(async (nextDraft: TrainingSetupDraft, sessionName?: string, options?:import("./useTrainingPilotController").TrainingStartOptions) => {
    if (isStarterPendingForLanguage(account.snapshot, trainingLanguageCode) && !options?.trainingId) { setPresetMessage(accountCopy.preparingStarter); return; }
    if (isTrainingSetupPaused(nextDraft) || trainingLanguageLoading || pendingLanguage || startBlocked || !material.currentLanguageAllowed || !isTrainingSetupMaterialAvailable(nextDraft, lists, dictionaries)) return;
    if (nextDraft.family === "word-in-context" && translationTargetLanguageCode === null) return;
    setFailedStart(null);
    if (foreignLanguage && trainingLanguageCode) {
      if (!onTrainingLanguageChange) { setPresetMessage(t.materialUnavailable); return; }
      setQueuedLanguageStart({owner:userId,pausedId,language:trainingLanguageCode,draft:structuredClone(nextDraft),name:sessionName,options});
      onTrainingLanguageChange(trainingLanguageCode);
      return;
    }
    const started = await (options?onStart(nextDraft,sessionName,options):sessionName?onStart(nextDraft,sessionName):onStart(nextDraft));
    if (started === false) {
      const scopeLabel = nextDraft.librarySelection?.labelName ?? (nextDraft.materialMode === "all-dictionaries"
        ? t.allDictionaries
        : nextDraft.materialMode === "selected-dictionaries"
          ? (nextDraft.dictionaryIds ?? []).map(id => dictionaries.find(source => source.value === id)?.label).filter(Boolean).join(", ") || t.materialUnavailable
          : lists.find(option => option.value === nextDraft.listValue)?.label ?? t.selectedMaterial);
      setFailedStart({draft: {...nextDraft}, sessionName, scopeLabel, options,
        ownerId: userId, languageCode: trainingLanguageCode});
      setScreen("today");
    }
  }, [account.snapshot, accountCopy.preparingStarter, trainingLanguageLoading, pendingLanguage, startBlocked, material.currentLanguageAllowed, lists, dictionaries, translationTargetLanguageCode, onStart, t, userId, trainingLanguageCode,foreignLanguage,onTrainingLanguageChange,pausedId]);
  useEffect(() => {
    if (!queuedLanguageStart) return;
    // A catalog retry or a different run must never silently launch an earlier request.
    if (queuedLanguageStart.owner !== userId || queuedLanguageStart.pausedId !== pausedId ||
        queuedLanguageStart.language !== trainingLanguageCode || status === "error" || material.status === "error" ||
        (sourceReferenceBlocked && collectionReferences.status === "error")) {
      setQueuedLanguageStart(null);
      return;
    }
    if (queuedLanguageStart.language !== actualTrainingLanguage || trainingLanguageLoading || dictionariesLoading ||
        scenarioLoading || startBlocked || material.status !== "ready") return;
    setQueuedLanguageStart(null);
    if (!material.currentLanguageAllowed || !isTrainingSetupMaterialAvailable(queuedLanguageStart.draft,lists,dictionaries)) {
      setPresetMessage(t.materialUnavailable);
      return;
    }
    void requestStart(queuedLanguageStart.draft,queuedLanguageStart.name,queuedLanguageStart.options);
  }, [queuedLanguageStart,userId,pausedId,trainingLanguageCode,status,material.status,sourceReferenceBlocked,
    collectionReferences.status,actualTrainingLanguage,trainingLanguageLoading,dictionariesLoading,scenarioLoading,
    startBlocked,material.currentLanguageAllowed,lists,dictionaries,t.materialUnavailable,requestStart]);
  const startErrorCopy = startError === "training_session_start_timeout"
    ? t.startTimeout
    : startError === "training_session_start_failed" || startError === "training_scope_update_failed"
      || startError === "training_session_superseded"
      || startError === "training_idiom_start_failed" || startError === "training_sentences_start_failed"
      ? t.startFailed
      : startError === "training_grade_delivery_pending" ? t.gradePending
      : startError === "training_material_unavailable" || startError === "training_idiom_unavailable"
        || startError === "training_sentences_unavailable" ? t.materialUnavailable
      : startError === "training_no_matching_cards" ? localizedField("trainingScreen", "noMatchingCards")[interfaceLanguage]
      : null;

  const cardFailure = startErrorCopy ?? (startError === "platform_v2_lookup_failed" ? t.cardLookupFailed
    : startError === "training_material_unavailable" ? t.materialUnavailable
    : startError === "training_resume_failed" ? t.resumeError : t.cardError);
  const preparationNotice = cardPreparationStatus === "error" &&
    <p role="alert">{cardFailure} <button type="button" onClick={onRetryCard}>{t.retryCard}</button></p>;
  useLayoutEffect(() => {
    if (!assistantFacts) return;
    assistantFacts.current = {
      recipe: availabilityRecipe && !pendingLanguage && !trainingLanguageLoading && material.status === "ready" &&
        availabilityRecipe.languageCode === trainingLanguageCode && material.currentLanguageAllowed &&
        isTrainingSetupMaterialAvailable(availabilityRecipe.draft, lists, dictionaries)
        ? {languageCode:availabilityRecipe.languageCode, draft:availabilityRecipe.draft} : undefined,
      source: screen === "setup" ? selectedList ?? null : currentReferenceOption?.label ?? null,
      studying: availability?.totalReviews ?? null, dueNow: availability?.dueToday ?? null,
      newAvailable: availability?.stillNew ?? null,
      sessionName: ownedSession ? activeSessionLabel ?? null : null,
      sessionPlanned: ownedSession?.total ?? null, sessionCompleted: ownedSession?.completed ?? null,
      error: cardPreparationStatus === "error" ? cardFailure : sessionResumeStatus === "error" ? t.resumeError : null,
    };
    return () => { assistantFacts.current = null; };
  });
  useEffect(() => {
    if (!selectedIntent || selectedIntent.userId !== userId || selectedIntent.language !== trainingLanguageCode || trainingLanguageLoading || scenarioLoading || pendingLanguage || account.status !== "ready" || (selectedIntent.action === "launch" && startBlocked)) return;
    const selected = account.snapshot.document.trainings.find(item => item.id === selectedIntent.id && item.languageCode === trainingLanguageCode);
    setSelectedIntent(null);
    if (!selected) { setPresetMessage(accountCopy.conflict); return; }
    if (selectedIntent.action === "edit" || selectedIntent.action === "edit-session") {
      setEditorSection(selectedIntent.action === "edit-session" ? "session" : undefined);
      replaceDraft({...selected.draft,sessionSize:selected.draft.sessionSize??DEFAULT_SESSION_SIZE});
      setTrainingName(selected.name);
      setEditingPresetId(selected.id); setPresetMessage(""); setScreen("setup");
    } else if (selectedIntent.action === "load") {
      onLoadTraining?.(selected);
    } else if (!isTrainingSetupMaterialAvailable(selected.draft,lists,dictionaries)) {
      setPresetMessage(t.materialUnavailable);
    } else if (isTrainingSetupDraftSupported(selected.draft,scenarios)) {
      void requestStart(selected.draft, selected.name,{trainingId:selected.id});
    } else setPresetMessage(t.chooseGoal);
  }, [selectedIntent, userId, trainingLanguageCode, trainingLanguageLoading, scenarioLoading, pendingLanguage, account.status, account.snapshot.document.trainings, startBlocked, accountCopy.conflict, scenarios, lists, dictionaries, requestStart, onLoadTraining, t.chooseGoal, t.materialUnavailable, replaceDraft]);

  const handledMaterialIntent = useRef<number | null>(null);
  useEffect(() => {
    if (!materialIntent || handledMaterialIntent.current === materialIntent.key) return;
    const finish = () => { handledMaterialIntent.current = materialIntent.key; onMaterialIntentConsumed?.(); };
    if (materialIntent.userId !== userId) { finish(); return; }
    if (material.status !== "ready") return;
    if (!trainingLanguageOptions.some(option => option.value === materialIntent.languageCode)) {
      finish(); setPresetMessage(t.materialUnavailable); return;
    }
    if (materialIntent.languageCode !== trainingLanguageCode) {
      if (pendingLanguage !== materialIntent.languageCode) {
        setPendingLanguage(materialIntent.languageCode);
        if (hasOwnedSession) {
          if (userId) announceStarterLanguageSelection(userId, materialIntent.languageCode);
          setEditorLanguage({ owner: userId, code: materialIntent.languageCode });
        } else onTrainingLanguageChange?.(materialIntent.languageCode);
      }
      return;
    }
    if (trainingLanguageLoading || pendingLanguage) return;
    finish();
    setSelectedIntent(null); setTrainingName(null); setEditingPresetId(null); setPresetMessage("");
    const base=screen==="today"?(ownedSession?.draft??selectedTraining?.draft??initialDraft):draft;
    const applyMaterial = screen === "today" ? replaceDraft : setDraft;
    applyMaterial({ ...base, sessionSize: screen === "today" ? defaultSessionSize : draft.sessionSize, ...materialIntent.material });
    setScreen("setup");
  }, [materialIntent, onMaterialIntentConsumed, userId, material.status, trainingLanguageOptions, trainingLanguageCode, trainingLanguageLoading, pendingLanguage, onTrainingLanguageChange, initialDraft, t.materialUnavailable,hasOwnedSession,screen,ownedSession?.draft,selectedTraining?.draft,draft,defaultSessionSize,replaceDraft]);

  // New recipes have no stored version. Capture the values at entry, before
  // account defaults or the editor language can change underneath the draft.
  const openedRecipe = useRef<SavedTraining | null>(null);
  const [discardEditor, setDiscardEditor] = useState(false);
  useLayoutEffect(() => {
    if (screen !== "setup" || editorOwner.current !== userId) {
      openedRecipe.current = null;
      setDiscardEditor(false);
    } else if (!openedRecipe.current) {
      openedRecipe.current = {
        id: editingPresetId ?? "", name: trainingName ?? "",
        languageCode: trainingLanguageCode ?? "nl", draft,
      };
    }
  }, [screen, userId, editingPresetId, trainingName, trainingLanguageCode, draft]);
  const closeEditor = () => {
    if (account.pending || startPending) return;
    setQueuedLanguageStart(null);
    setEditorLanguage(null);
    setPendingLanguage(null);
    setScreen("today");
  };
  const requestCloseEditor = () => {
    if (account.pending || startPending) return;
    const changed = editingTraining ? unsavedChanges : hasUnsavedTrainingChanges(openedRecipe.current ?? undefined, {
      name: trainingName ?? "", languageCode: pendingLanguage ?? trainingLanguageCode ?? "nl", draft,
    });
    if (changed) setDiscardEditor(true);
    else closeEditor();
  };
  useBackLayer(screen === "setup", requestCloseEditor, -2);

  const recoveryOptions = onTrainingLanguageChange && accountMaterial?.status === "ready" ? {
    languages: trainingLanguageOptions.filter(option => option.value !== trainingLanguageCode &&
      accountMaterial.catalog.some(item => item.code === option.value && item.hasTrainingEligibleLists)),
    onChoose: onTrainingLanguageChange,
  } : undefined;

  // Do not announce a missing source while the explicit Pick is still being checked.
  if (screen === "today" && materialIntent?.material.listValue?.startsWith("curated:") &&
      materialIntent.userId === userId && material.status !== "ready") {
    return material.status === "loading" ? <DelayedReadNotice><ReadPlaceholder multiline label={materialCopy.loading}/></DelayedReadNotice> : materialNotice;
  }

  if (screen === "today" && status !== "ready" && !pausedId) {
    if (status === "empty" || status === "first-use") {
      const noMaterial = material.status === "ready" && !trainingLanguageLoading && !dictionariesLoading &&
        (!material.currentLanguageAllowed || (!lists.some(list => !list.disabled) && !dictionaries.length));
      return <TrainingSetupEmptyState
        interfaceLanguage={interfaceLanguage}
        status={status}
        onSetUp={() => openSetup()}
        materialRecovery={noMaterial && onManageLanguages && onOpenLibrary
          ? { onManageLanguages, onOpenLibrary } : undefined}
        recoveryOptions={recoveryOptions}
      />;
    }
    if (startupPresentationManaged) return null;
    return <div className="fixed inset-0 z-50" data-testid="training-startup-recovery">
      {status === "error"
        ? <StartupRecovery language={interfaceLanguage} context="training" onRetry={onRetry} />
        : <StartupStatus language={interfaceLanguage} />}
    </div>;
  }

  if (screen === "today") {
    return <TrainingScreenTransition screen="today"><AccountTrainingOverview key={overviewRevision} pauseOverviewReads={pauseOverviewReads} wordProgress={wordProgress} onBrowseEditorial={onBrowseEditorial && (listId=>onBrowseEditorial(listId,trainingLanguageCode))} availability={availability} selectedTrainingId={selectedTrainingId} ownerId={userId} emptyTraining={emptyTraining} onEarlyReview={training=>void requestStart({...training.draft,cardFilter:"review"},training.name,{...(training.id === "current-setup" ? {} : {trainingId:training.id}),reviewTiming:"early"})} interfaceLanguage={interfaceLanguage} languageCode={trainingLanguageCode??"nl"}
      languageOptions={trainingLanguageOptions} lists={lists} dictionaries={dictionaries} scenarios={scenarios}
      sourcesSettled={material.status==="ready"&&!trainingLanguageLoading&&!dictionariesLoading}
      onBrowseLabel={onBrowseLabel} onBrowseCollection={onBrowseCollection}
      onManageLanguages={onManageLanguages} onOpenLibrary={onOpenLibrary} recoveryOptions={recoveryOptions}
      snapshot={account.snapshot} accountStatus={account.status} initialDraft={initialDraft}
      preferSelected={Boolean(preview)}
      onSelectCurrentSession={()=>{
        setHighlighted({ownerId:userId,id:null});
        setQueuedLanguageStart(null);
        setEditorLanguage(null);
        setSelectedIntent(null);
        setFailedStart(null);
        setPresetMessage("");
      }}
      ownedSession={hasOwnedSession?ownedSession:undefined} activeSessionLabel={activeSessionLabel}
      launchPending={startPending||Boolean(queuedLanguageStart)} pending={startPending||Boolean(queuedLanguageStart)||scenarioLoading||Boolean(selectedIntent)} ready={status==="ready"&&!startBlocked&&!trainingLanguageLoading}
      dailyLimitReached={dailyLimitReached} continueDisabled={continueDisabled} materialUnavailable={t.materialUnavailable} partialMaterialNotice={t.partialDictionaryAccess} setupUnavailable={t.chooseGoal}
      translationUnavailable={t.contextLanguageNeeded} translationLanguage={primary} secondaryTranslationLanguage={secondary}
      onCreate={() => openSetup()} onEditCurrentSession={()=>{openSetup(initialDraft.sessionSize);setEditorSection("session");}} onDefaultLaunch={()=>void requestStart(initialDraft)} onContinue={onContinue}
      onRetry={()=>void account.reload()} onSelect={(training,action)=>{
        if (!(action === "load" && pausedId && training.id === ownedSession?.trainingId) &&
            !(action === "launch" ? trainingLanguageOptions : readableLanguageOptions).some(option=>option.value===training.languageCode)) { setPresetMessage(t.materialUnavailable); return; }
        selectTraining(training, action);
      }}>
      {status === "error" && <p role="alert">{localizedField("trainingSetup", "languageMaterialError")[interfaceLanguage]} <button type="button" onClick={onRetry}>{localizedField("trainingSetup", "retry")[interfaceLanguage]}</button></p>}
      {sourceReferenceNotice}
      {materialNotice}
      {presetMessage&&<p role="status">{presetMessage}</p>}
      {(startError === "training_catalog_unconfirmed" || startError === "training_plan_unavailable") && failedStartContextMatches && <p role="alert">{t.materialUnavailable}</p>}
      {startErrorCopy && failedStart && failedStartContextMatches && <p role="alert">{startErrorCopy} <strong>{failedStart.sessionName || failedStart.scopeLabel}</strong>{!startPending && <button type="button" onClick={() => void requestStart(failedStart.draft, failedStart.sessionName, failedStart.options)}>{t.retryStart}</button>}</p>}
      {sessionResumeStatus!=="ready"&&<p className={sessionResumeStatus==="error" ? undefined : "sr-only"} role={sessionResumeStatus==="error"?"alert":"status"}>{sessionResumeStatus==="pending"?t.resumePending:t.resumeError}{sessionResumeStatus==="error"&&<button onClick={onRetryResume}>{t.retryResume}</button>}</p>}
      {preparationNotice}
    </AccountTrainingOverview></TrainingScreenTransition>;
  }

  const understandingScenario = scenarios.find(
    (option) => option.value === "understanding",
  );
  const idiomScenario = scenarios.find((option) => option.value === "idiom");
  const selectFamily = (family: TrainingExerciseFamily) => {
    if (family === activeFamily) return;
    const scenario = family === "idiom" ? idiomScenario : family === "sentence" ? scenarios.find((option) => option.value === "sentences") : understandingScenario;
    if (!scenario) return;
    if (activeFamily === "meaning") draftWordModes.current = draft.modes;
    const wordModes = draftWordModes.current;
    const modes: TrainingMode[] = family === "word-in-context"
      ? ["definition-to-word"]
      : family === "meaning" && wordModes?.every(mode => scenario.modes?.includes(mode))
        ? wordModes
        : defaultModesForScenario(scenario);
    setDraft((current) => ({
      ...current,
      family,
      scenarioId: scenario.value,
      ...(family === "idiom" && !current.sourceWordStatus ? {sourceWordStatus: "all" as const} : {}),
      modes,
      ...(family !== "meaning" && current.sessionSize === "all-due-today"
        ? { sessionSize: defaultSessionSize }
        : {}),
    }));
  };
  const toggleMode = (mode: TrainingMode) => {
    if (!selectedScenario?.modes?.includes(mode)) return;
    setDraft((current) => {
      const active = current.modes.includes(mode);
      if (activeFamily === "word-in-context") return current;
      if (activeFamily !== "meaning" && activeFamily !== "idiom") {
        return {
          ...current,
          scenarioId: selectedScenario.value,
          modes: [mode],
        };
      }
      if (active && current.modes.length === 1) return current;
      return {
        ...current,
        scenarioId: selectedScenario.value,
        modes: active
          ? current.modes.filter((candidate) => candidate !== mode)
          : [...current.modes, mode],
      };
    });
  };
  const changeMix = (index: number) =>
    setDraft((current) => {
      const selection = mixStepSelection(index, current.newReviewRatio);
      return {
        ...current,
        ...selection,
      };
    });

  const sourceLoading = Boolean(pendingLanguage) || trainingLanguageLoading || dictionariesLoading ||
    material.status === "loading" || (sourceReferenceBlocked && collectionReferences.status !== "error");
  const collectionUnavailable = (Boolean(readablePick) || collectionValue(draft).startsWith("user:")) &&
    !draftMaterialAvailable && !sourceLoading && !sourceReferenceBlocked && material.status === "ready";
  const needsSource = !editingPresetId && !draftMaterialAvailable && !sourceLoading && !sourceReferenceBlocked && material.status === "ready";
  const startDraft = () => {
    const unchanged = editingTraining && !hasUnsavedTrainingChanges(editingTraining, {
      name:trainingName ?? selectedList ?? "", languageCode:trainingLanguageCode ?? "nl", draft,
    });
    void requestStart(draft,trainingName ?? draft.librarySelection?.labelName,
      unchanged ? {trainingId:editingTraining.id} : undefined);
  };
  return <TrainingScreenTransition screen="setup"><>
    <ApprovedTrainingBuilder key={userId} ownerId={userId}
    sourceUnavailable={collectionUnavailable}
    initialSection={editorSection} needsSource={needsSource} availability={draftMaterialAvailable ? availabilityResult : undefined} onAvailabilityRetry={availabilityResult.reload}
    interfaceLanguage={interfaceLanguage} draft={draft} languageCode={trainingLanguageCode??"nl"} languageOptions={hasOwnedSession && material.currentLanguageAllowed ? trainingLanguageOptions.filter(item => item.value === trainingLanguageCode) : trainingLanguageOptions}
    lists={lists} dictionaries={dictionaries} sources={sources} scenarios={scenarios}
    sourceLoading={sourceLoading}
    languagePending={trainingLanguageLoading||Boolean(pendingLanguage)||Boolean(queuedLanguageStart)||startPending} dictionariesLoading={dictionariesLoading||foreignLanguage&&editorCatalog.status==="loading"} translationLanguage={translationTargetLanguageCode}
    name={trainingName??selectedList??getUiMessages(interfaceLanguage).builder.customTraining} onNameChange={setTrainingName} onLanguageChange={language => {
      if (language === trainingLanguageCode) return;
      setPendingLanguage(language);
      // Recovering from a paused language still changes the active language.
      if (editorLanguage || (hasOwnedSession && ownedSession && material.currentLanguageAllowed)) {
        if (userId && !ownedSession) announceStarterLanguageSelection(userId, language);
        setEditorLanguage({ owner: userId, code: language });
      } else onTrainingLanguageChange?.(language);
    }}
    onDraftChange={setDraft} onSelectFamily={selectFamily} onToggleMode={toggleMode} onMixChange={changeMix} onBack={requestCloseEditor}
    confirmDiscard={discardEditor ? {keep: () => setDiscardEditor(false), discard: closeEditor} : undefined}
    hasUnsavedChanges={unsavedChanges}
    editing={Boolean(editingPresetId)} onSave={savePreset} onSaveAs={savePreset}
    onDelete={editingTraining?async()=>{const removed=await accountAction(()=>account.remove(editingTraining.id));if(removed){setEditingPresetId(null);setEditorLanguage(null);setScreen("today");}return removed;}:undefined}
    deletionChangesMain={Boolean(editingTraining && account.snapshot.document.mainTrainingId===editingTraining.id && account.snapshot.document.trainings.length>1)} deleteDisabled={account.pending||account.status!=="ready"}
    onBeginSave={()=>setPresetMessage("")} onStart={startDraft} canSave={canSaveAccount}
    saveDisabled={sourceLoading||account.status!=="ready"||account.pending||!draftScenarioSupported||!draftMaterialAvailable||trainingLanguageLoading||Boolean(pendingLanguage)}
    startDisabled={(draft.family === "word-in-context" && translationTargetLanguageCode === null)||sourceLoading||(isStarterPendingForLanguage(account.snapshot, trainingLanguageCode) && (!editingTraining || hasUnsavedTrainingChanges(editingTraining,{name:trainingName??selectedList??"",languageCode:trainingLanguageCode??"nl",draft})))||Boolean(queuedLanguageStart)||!canSaveAccount||account.status!=="ready"||account.pending||isTrainingSetupPaused(draft)||startPending||scenarioLoading||startBlocked||!material.currentLanguageAllowed||!draftScenarioSupported||!draftMaterialAvailable||trainingLanguageLoading||Boolean(pendingLanguage)}
    saveLabel={editingPresetId?(localizedField("trainingSetup", "saveChanges"))[interfaceLanguage]:accountCopy.save} startLabel={sourceLoading||scenarioLoading?(localizedField("trainingSetup", "start"))[interfaceLanguage]:!draftScenarioSupported?t.chooseGoal:!draftMaterialAvailable&&!sourceReferenceBlocked&&!collectionUnavailable&&!needsSource?t.materialUnavailable:(localizedField("trainingSetup", "start"))[interfaceLanguage]}
    saveNotice={presetMessage} notice={<>
      {status === "error" && <p role="alert">{localizedField("trainingSetup", "languageMaterialError")[interfaceLanguage]} <button type="button" onClick={onRetry}>{localizedField("trainingSetup", "retry")[interfaceLanguage]}</button></p>}
      {!sourceLoading && sourceReferenceNotice}
      {(!sourceLoading || material.status === "error") && materialNotice}
      {!sourceLoading && presetMessage&&<p role="status">{presetMessage}</p>}
      {sessionResumeStatus==="error"&&<p role="alert">{t.resumeError}<button onClick={onRetryResume}>{t.retryResume}</button></p>}
      {preparationNotice}
    </>}/></></TrainingScreenTransition>
  ;

}
