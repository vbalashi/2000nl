"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { localizedField, localizedSection } from "@/lib/i18n/catalog";

import {VocabularyFilters,VocabularyFilterSummary} from "@/components/practice/vocabulary/VocabularyFilters";
import {DEFAULT_VOCABULARY_SELECTION} from "@/lib/vocabulary/selection";
import {partCode,partId} from "@/lib/vocabulary/partsOfSpeech";
import {SessionMix,SessionSizeIcon} from "./SessionSummaryIcons";
import {DirectionIcon,SourceWordIcon} from "./ExerciseSummaryIcons";
import {SourceWordSelection} from "./SourceWordSelection";
import {usesSourceWordSelection} from "@/lib/training/sourceWordSelection";
import {SettingsHelp} from "@/components/practice/settings/SettingsHelp";
import {TrainingAvailabilityStrip} from "./TrainingAvailabilityStrip";
import type {TrainingAvailabilityState} from "@/lib/training/availability/useTrainingAvailability";
import {signalOnboarding} from "@/lib/onboarding/signals";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import React, { useId, useEffect, useState, useRef, useLayoutEffect } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Trash2,
  Save,
  X,
  Pencil,
} from "lucide-react";
import {
  singleNounArticle,
} from "@/lib/training/nounArticles";
import { DirectionCard } from "@/components/practice/builder/DirectionCard";
import { directionExample } from "@/lib/training/directionExamples";
import { BuilderSection } from "@/components/practice/builder/BuilderSection";
import { BuilderChoice } from "@/components/practice/builder/BuilderChoice";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import actions from "@/components/practice/ui/launchAction.module.css";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import {
  formatUiMessage,
  getUiMessages,
  formatUiCount,
} from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import type { TrainingSetupOption } from "@/lib/training/setups/availability";
import type {
  TrainingExerciseFamily,
  TrainingMode,
  TrainingSessionSize,
} from "@/lib/types";
import { exerciseSummary } from "@/lib/training/exerciseSummary";
import { YouTubeActivityFilter } from "./YouTubeActivityFilter";
import { TrainingSourcePicker } from "./TrainingSourcePicker";
import { TrainingMixPicker } from "@/components/training/pilot/TrainingMixPicker";
import { TrainingSessionSizePicker } from "@/components/training/pilot/TrainingSessionSizePicker";
import s from "@/components/training/pilot/approvedTrainingBuilder.module.css";

type Props = {
  ownerId?: string;
  needsSource?: boolean;
  sourceUnavailable?: boolean;
  initialSection?: "session";
  availability?:TrainingAvailabilityState;
  onAvailabilityRetry?:()=>void;
  interfaceLanguage: OnboardingLanguage;
  draft: TrainingSetupDraft & { sessionSize: TrainingSessionSize };
  languageCode: string;
  languageOptions: TrainingSetupOption[];
  lists: TrainingSetupOption[];
  dictionaries: TrainingSetupOption[];
  sources: TrainingSetupOption[];
  scenarios: TrainingSetupOption[];
  languagePending: boolean;
  dictionariesLoading: boolean;
  sourceLoading?: boolean;
  translationLanguage: string | null | undefined;
  name: string;
  onNameChange: (name: string) => void;
  onLanguageChange: (language: string) => void;
  onDraftChange: React.Dispatch<
    React.SetStateAction<
      TrainingSetupDraft & { sessionSize: TrainingSessionSize }
    >
  >;
  onSelectFamily: (family: TrainingExerciseFamily) => void;
  onToggleMode: (mode: TrainingMode) => void;
  onMixChange: (index: number) => void;
  onBack: () => void;
  confirmDiscard?: {keep: () => void; discard: () => void};
  onSave: (newName?: string) => Promise<boolean>;
  editing?: boolean;
  hasUnsavedChanges?: boolean;
  onSaveAs?: (newName: string) => Promise<boolean>;
  onDelete?: () => boolean | Promise<boolean>;
  deletionChangesMain?: boolean;
  deleteDisabled?: boolean;
  saveAsLabel?: string;
  deleteLabel?: string;
  onBeginSave: () => void;
  onStart: () => void;
  saveDisabled: boolean;
  startDisabled: boolean;
  saveLabel: string;
  startLabel: string;
  canSave: boolean;
  notice?: React.ReactNode;
  saveNotice?: string;
  accountControls?: React.ReactNode;
};
/** Controlled presentation: the production controller retains catalog, draft and start ownership. */
export function ApprovedTrainingBuilder(p: Props) {
  const messages = getUiMessages(p.interfaceLanguage),
    b = messages.builder,
    o = messages.trainingOverview,
    c = messages.trainingBuilder;
  const ratioLabel = (n: number) =>
    formatUiCount(p.interfaceLanguage, n, b, "ratio");
  const saveAsLabel =
    p.saveAsLabel ??
    localizedField("trainingBuilderActions", "saveAs")[
      p.interfaceLanguage
    ];
  const deleteLabel =
    p.deleteLabel ??
    localizedField("trainingBuilderActions", "delete")[p.interfaceLanguage];
  const uid = useId();
  const builderRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = builderRef.current;
    if (!node) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const save = node.querySelector<HTMLButtonElement>(
        `.${s.updateGroup}>button`,
      );
      if (!save) return;
      const span = document.createElement("span");
      Object.assign(span.style, {
        position: "absolute",
        visibility: "hidden",
        whiteSpace: "nowrap",
        font: getComputedStyle(save).font,
      });
      node.append(span);
      span.textContent = p.saveLabel;
      const saveWidth = span.getBoundingClientRect().width + 63;
      span.textContent = p.startLabel;
      const startWidth = span.getBoundingClientRect().width + 24;
      span.remove();
      node.style.setProperty(
        "--builder-action-width",
        Math.ceil(Math.max(168, saveWidth, startWidth)) + "px",
      );
    };
    measure();
    document.fonts?.ready.then(measure);
    return () => {
      cancelled = true;
    };
  }, [p.saveLabel, p.startLabel]);
  const [open, setOpen] = useState<string[]>(p.initialSection?[p.initialSection]:[]);
  useEffect(() => {
    if (p.needsSource) setOpen(current => current.includes("source") ? current : [...current, "source"]);
  }, [p.needsSource, p.languageCode]);
  useLayoutEffect(() => {
    if (p.initialSection !== "session") return;
    const frame=requestAnimationFrame(() => builderRef.current?.querySelector<HTMLElement>(`#${CSS.escape(uid+"-session-body")}`)?.parentElement?.scrollIntoView({block:"nearest"}));
    return () => cancelAnimationFrame(frame);
  }, [p.initialSection,uid]);
  const [saveOpen, setSaveOpen] = useState(false),
    [copyOpen, setCopyOpen] = useState(false),
    [deleteOpen, setDeleteOpen] = useState(false),
    [dialogName, setDialogName] = useState(""),
    [saving, setSaving] = useState(false);
  const [discardName, setDiscardName] = useState(false);
  const originalDialogName = useRef("");
  const openName = (copy: boolean) => {
    originalDialogName.current = p.name;
    setDialogName(p.name);
    if (copy) setCopyOpen(true);
    else setSaveOpen(true);
  };
  const closeName = () => {
    setDiscardName(false);
    setSaveOpen(false);
    setCopyOpen(false);
  };
  const confirmation = discardName ? {keep: () => setDiscardName(false), discard: closeName} : p.confirmDiscard;
  const discardCopy = localizedSection("personalNote")[p.interfaceLanguage];
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const saveMenuTrigger = useRef<HTMLElement>(null);
  const closeSaveMenu = () => {
    setSaveMenuOpen(false);
    saveMenuTrigger.current?.focus({ preventScroll: true });
  };
  useBackLayer(saveMenuOpen, closeSaveMenu);
  const toggle = (key: string) => {
    setOpen((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  };
  const language = (code: string) =>
    new Intl.DisplayNames([p.interfaceLanguage], { type: "language" }).of(
      code,
    ) ?? code.toUpperCase();
  const family = p.draft.family ?? "meaning";
  const familyName =
    family === "idiom"
      ? o.exerciseType.Idioms
      : family === "sentence"
        ? c.pausedSentenceLabel
        : family === "word-in-context"
          ? c.wordInContext
          : o.exerciseType.Words;
  const direction =
    family === "word-in-context"
      ? c.contextDirection
      : p.draft.modes
          .map((mode) =>
            mode === "word-to-definition"
              ? o.direction.Direct
              : mode === "definition-to-word"
                ? o.direction.Reverse
                : p.scenarios.find((item) => item.value === p.draft.scenarioId)
                    ?.label,
          )
          .filter(Boolean)
          .join(" + ");
  const sourceWordCopy=localizedSection("sourceWordSelection")[p.interfaceLanguage];
  const sourceStatus=p.draft.sourceWordStatus === "all" ? "all" : "learning";
  const fullExerciseSummary=[exerciseSummary(family, familyName, direction),usesSourceWordSelection(family)?`${sourceWordCopy.title}: ${sourceWordCopy[sourceStatus]}`:null].filter(Boolean).join(" · ");
  const balance =
    p.draft.cardFilter === "review"
      ? c.reviewsOnly
      : p.draft.cardFilter === "new"
        ? c.newOnly
        : ratioLabel(p.draft.newReviewRatio);
  const materialMode = p.draft.materialMode ?? "collection";
  const sourceLoading = p.sourceLoading ?? (p.languagePending || p.dictionariesLoading);
  const material = p.needsSource ? localizedField("trainingSetup", "chooseDictionaryOrCollection")[p.interfaceLanguage] : p.draft.librarySelection?.labelId ? p.draft.librarySelection.labelName??(localizedField("trainingBuilderActions", "selectedLabel"))[p.interfaceLanguage] :
    materialMode === "all-dictionaries"
      ? c.allDictionaries
      : materialMode === "selected-dictionaries"
        ? (p.draft.dictionaryIds ?? [])
            .map(
              (id) => p.dictionaries.find((item) => item.value === id)?.label,
            )
            .filter(Boolean)
            .join(", ") || c.selectDictionary
        : p.lists.find((item) => item.value === p.draft.listValue)?.label ||
          c.materialUnavailable;
  const filterValue={vocabulary:p.draft.vocabulary??DEFAULT_VOCABULARY_SELECTION,parts:(p.draft.partOfSpeech??[]).map(partId).filter((id):id is NonNullable<typeof id>=>Boolean(id)),article:singleNounArticle(p.draft.nounArticles??[])};
  const selectedVideo = p.sources.find(item => item.youtubeId && item.value === p.draft.sourceValue);
  const showYouTube = p.draft.sourceValue === "kind:youtube" || p.sources.some(item => item.youtubeId);
  const videoFilter = Boolean(selectedVideo || p.draft.sourceValue === "kind:youtube");
  const activityScope = [
    !videoFilter && p.draft.sourceValue !== "all"
      ? p.sources.find(option => option.value === p.draft.sourceValue)?.label ??
        (p.draft.sourceValue === "kind:youtube" ? c.youtube : localizedField("trainingBuilderActions", "savedSource")[p.interfaceLanguage])
      : null,
    p.draft.dateWindow !== "all"
      ? p.draft.dateWindow === "today" ? c.today
        : p.draft.dateWindow === "yesterday" ? c.yesterday
          : `${c.daysAgo}: ${p.draft.daysAgo ?? 7}`
      : null,
  ].filter(Boolean).join(" · ");
  const size = p.draft.sessionSize ?? defaultSessionLength;
  const section = (
    key: string,
    title: string,
    summary: React.ReactNode,
    children: React.ReactNode,
    headerActions?: React.ReactNode,
  ) => (
    <BuilderSection
      id={`${uid}-${key}`}
      title={title}
      summary={summary}
      headerActions={headerActions}
      open={open.includes(key)}
      onToggle={() => toggle(key)}
    >
      {children}
    </BuilderSection>
  );
  const scenario = p.scenarios.find(
    (item) => item.value === p.draft.scenarioId,
  );
  const save = async () => {
    setSaving(true);
    try {
      if (copyOpen ? await p.onSaveAs?.(dialogName.trim()) : await p.onSave(saveOpen ? dialogName : undefined)) {
        signalOnboarding("training-saved");
        closeName();
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <div
      data-onboarding="builder" data-material-mode={p.draft.materialMode ?? "selected-dictionaries"} ref={builderRef}
      className={`${theme.theme} ${s.builder} session-builder-standard`}
      data-colour-mode="app"
      lang={p.interfaceLanguage}
    >
      <div className={s.viewport}>
        <div className={s.fieldsViewport} data-builder-fields>
          <div className={s.main}>
            <header className={s.header}>
              <button type="button" onClick={p.onBack}>
                <ArrowLeft size={16} className="rtl:-scale-x-100" /> <span>{b.back}</span>
              </button>
              <h1 className={s.visuallyHidden}>{b.title}</h1>
            </header>
            {
              <TrainingName
                label={b.trainingName}
                name={p.name}
                onChange={p.onNameChange}
                disabled={saving}
              />
            }
            {activityScope && <p className={`${s.help} ${s.activityNotice}`}>
              {formatUiMessage(localizedField("trainingBuilderActions", "activityScopeNotice")[p.interfaceLanguage],{scope:activityScope})}
            </p>}
            <div className={`${s.section_group} builder-section-group`}>
              <section className={s.inline_language}>
                <h2>{b.language}</h2>
                <SegmentedControl standard label={b.language}>
                  {p.languageOptions.map((option) => (
                    <BuilderChoice
                      key={option.value}
                      active={option.value === p.languageCode}
                      disabled={p.languagePending}
                      onClick={() => p.onLanguageChange(option.value)}
                    >
                      {language(option.value)}
                    </BuilderChoice>
                  ))}
                </SegmentedControl>
              </section>
              <TrainingSourcePicker
                languageCode={p.languageCode}
                locale={p.interfaceLanguage}
                lists={p.lists}
                dictionaries={p.dictionaries}
                draft={p.draft}
                onChange={p.onDraftChange}
                disabled={p.languagePending || sourceLoading}
                materialLoading={sourceLoading}
                sourceSummary={material}
                expanded={open.includes("source")}
                renderSection={({ toolbar, content, summary }) => (
                  <BuilderSection
                    id={`${uid}-source`}
                    title={b.source}
                    summary={sourceLoading ? summary : p.sourceUnavailable ? c.materialUnavailable : p.needsSource ? material : summary}
                    open={open.includes("source")}
                    onToggle={() => toggle("source")}
                    headerChoices={toolbar}
                  >
                    {content}
                    {materialMode === "selected-dictionaries" &&
                      (p.draft.dictionaryIds ?? []).some(id => !p.dictionaries.some(option => option.value === id)) &&
                      !sourceLoading && <p role="status" className={s.help}>{c.partialDictionaryAccess}</p>}
                  </BuilderSection>
                )}
              />
              {section(
                "exercises",
                b.exercises,
                <span className={s.exerciseSummary} title={fullExerciseSummary}>
                  <span className={s.exerciseSummaryVisual} aria-hidden="true"><span>{familyName}</span>
                    {family!=="word-in-context"&&family!=="sentence"&&<DirectionIcon modes={p.draft.modes}/>}
                    {usesSourceWordSelection(family)&&<SourceWordIcon status={sourceStatus}/>}
                  </span><span className={s.visuallyHidden}>{fullExerciseSummary}</span>
                </span>,
                <>
                  <div className={`${s.field} ${s.filterRow}`}>
                    <h2>{b.exerciseType}</h2>
                    <SegmentedControl standard label={b.exerciseType}>
                      {(["meaning", "idiom", "word-in-context"] as const).map(
                        (value) => (
                          <BuilderChoice
                            key={value}
                            active={family === value}
                            disabled={
                              !p.scenarios.some(
                                (item) =>
                                  item.value ===
                                  (value === "idiom" ? "idiom" : "understanding"),
                              ) ||
                              (value === "word-in-context" &&
                                p.translationLanguage === null)
                            }
                            onClick={() => p.onSelectFamily(value)}
                          >
                            {value === "idiom"
                              ? o.exerciseType.Idioms
                              : value === "word-in-context"
                                ? c.wordInContext
                                : o.exerciseType.Words}
                          </BuilderChoice>
                        ),
                      )}
                    </SegmentedControl>
                  </div>
                  <div className={`${s.dynamicReveal} ${usesSourceWordSelection(family)?s.dynamicRevealOpen:""}`} aria-hidden={!usesSourceWordSelection(family)} ref={node=>{node?.toggleAttribute("inert",!usesSourceWordSelection(family))}}><div><div className={s.sourceWordReveal}><SourceWordSelection translation={family === "word-in-context"} language={p.interfaceLanguage} value={p.draft.sourceWordStatus ?? "learning"} onChange={sourceWordStatus=>p.onDraftChange(current=>({...current,sourceWordStatus}))}/></div></div></div>
                  {family === "sentence" && (
                    <p role="status" className={s.help}>
                      {c.sentencePaused}
                    </p>
                  )}
                  {family === "word-in-context" &&
                    p.translationLanguage === null && (
                      <p className={s.help}>{c.contextLanguageNeeded}</p>
                    )}
                  <div className={s.field}>
                    <h2>{b.direction}</h2>
                    <div className={s.directions}>
                      {(["word-to-definition", "definition-to-word"] as const)
                        .filter(
                          (mode) =>
                            ((family !== "sentence" &&
                              family !== "word-in-context") ||
                              mode === "definition-to-word") &&
                            scenario?.modes?.includes(mode),
                        )
                        .map((mode) => {
                          const example = directionExample(
                            p.languageCode,
                            family,
                            p.translationLanguage,
                          );
                          const direct = mode === "word-to-definition";
                          const prompt = example
                            ? example[direct ? 0 : 1]
                            : direct
                              ? family === "idiom"
                                ? o.exerciseType.Idioms
                                : o.exerciseType.Words
                              : family === "word-in-context"
                                ? c.contextPrompt
                                : family === "sentence"
                                  ? p.translationLanguage
                                    ? language(p.translationLanguage)
                                    : b.chooseTranslation
                                  : c.meaning;
                          const answer = example
                            ? example[direct ? 1 : 0]
                            : direct
                              ? c.meaning
                              : family === "sentence"
                                ? language(p.languageCode)
                                : family === "idiom"
                                  ? o.exerciseType.Idioms
                                  : o.exerciseType.Words;
                          return (
                            <DirectionCard
                              key={mode}
                              label={
                                family === "word-in-context"
                                  ? c.contextDirection
                                  : direct
                                    ? o.direction.Direct
                                    : o.direction.Reverse
                              }
                              labelIcon={family!=="word-in-context"&&family!=="sentence"?<DirectionIcon modes={[mode]}/>:undefined}
                              selected={p.draft.modes.includes(mode)}
                              onClick={
                                family === "word-in-context"
                                  ? undefined
                                  : () => p.onToggleMode(mode)
                              }
                              prompt={prompt}
                              answer={answer}
                              promptLanguage={
                                example
                                  ? !direct &&
                                    (family === "sentence" ||
                                      family === "word-in-context")
                                    ? (p.translationLanguage ?? undefined)
                                    : p.languageCode
                                  : undefined
                              }
                              answerLanguage={
                                example
                                  ? direct &&
                                    (family === "sentence" ||
                                      family === "word-in-context")
                                    ? (p.translationLanguage ?? undefined)
                                    : p.languageCode
                                  : undefined
                              }
                              classes={{
                                card: s.direction,
                                heading: s.directionHeading,
                                headingLabel: s.directionHeadingLabel,
                                check: s.directionCheck,
                                prompt: s.prompt,
                                arrow: s.directionArrow,
                                answer: s.answer,
                              }}
                            />
                          );
                        })}
                    </div>
                  </div>
                  <div className={s.field}>
                    <h2 className={s.helpHeading}>{b.answerMode}<SettingsHelp label={b.answerMode} text={localizedField("trainingBuilderActions", "responseModesHelp")[p.interfaceLanguage]}/></h2>
                    <SegmentedControl standard label={b.answerMode}>
                      <BuilderChoice active onClick={() => undefined}>
                        {b.answerModes["Reveal & self-rate"]}
                      </BuilderChoice>
                      <BuilderChoice active={false} disabled>
                        {b.answerModes["Type the answer"]}
                      </BuilderChoice>
                    </SegmentedControl>
                  </div>
                </>,
              )}
              {section(
                "filters",
                b.filters,
                <>
                  {videoFilter && <><bdi>{selectedVideo?.label ?? c.youtube}</bdi> · </>}
                  <VocabularyFilterSummary value={filterValue} language={p.interfaceLanguage}/>
                </>,
                <div>
                  {showYouTube && <YouTubeActivityFilter
                    key={p.ownerId} ownerId={p.ownerId} locale={p.interfaceLanguage}
                    visible={open.includes("filters")} sources={p.sources}
                    selected={p.draft.sourceValue}
                    onChange={sourceValue => p.onDraftChange(current => ({ ...current, sourceValue }))}
                  />}
                  <VocabularyFilters value={filterValue} language={p.interfaceLanguage} languageCode={p.languageCode} onChange={next=>p.onDraftChange(current=>({...current,...(next.vocabulary!==filterValue.vocabulary?{vocabulary:next.vocabulary}:{}),...(next.parts!==filterValue.parts||next.article!==filterValue.article?{partOfSpeech:next.parts.map(partCode),nounArticles:next.article?[next.article]:[]}: {})}))}/>
                  {p.draft.librarySelection&&(p.draft.librarySelection.articles||p.draft.librarySelection.query||p.draft.librarySelection.labelId||
                    p.draft.librarySelection.contains||(p.draft.librarySelection.progress&&p.draft.librarySelection.progress!=="all"))&&<p className={s.help}>{[p.draft.librarySelection.labelName,
                    p.draft.librarySelection.progress && p.draft.librarySelection.progress !== "all"
                      ? localizedSection("collectionWords")[p.interfaceLanguage][p.draft.librarySelection.progress] : null,
                    p.draft.librarySelection.contains,
                    p.draft.librarySelection.articles ? formatUiMessage(p.draft.librarySelection.articles.all ? messages.wordsBulk.allExceptShort : messages.wordsBulk.selectedShort,
                      {count:new Intl.NumberFormat(p.interfaceLanguage).format(p.draft.librarySelection.articles.groups.length)}) : null,
                    p.draft.librarySelection.query?`${messages.librarySearch.labels[p.draft.librarySelection.category]}: «${p.draft.librarySelection.query}»`:null].filter(Boolean).join(" · ")} <button type="button" onClick={()=>p.onDraftChange(current=>({...current,librarySelection:(!current.materialMode||current.materialMode==="collection")&&current.librarySelection?.languageCode?{languageCode:current.librarySelection.languageCode,query:"",category:"headwords"}:undefined}))}>{localizedField("trainingBuilderActions", "clearLibrarySelection")[p.interfaceLanguage]}</button></p>}
                </div>,
                <SettingsHelp label={b.filters} text={localizedField("trainingBuilderActions", "filtersHelp")[p.interfaceLanguage]}/>,
              )}
              {section(
                "session",
                b.session,
                <span className={s.sessionSummary} title={`${size === "all-due-today" ? c.allDueToday : formatUiCount(p.interfaceLanguage,size,messages.collections,"card")} · ${balance}`}><span aria-hidden="true"><span className={s.sessionIcon}><SessionSizeIcon/></span>{" "}{size === "all-due-today" ? c.allDueToday : formatUiCount(p.interfaceLanguage,size,messages.collections,"card")}{" · "}<SessionMix filter={p.draft.cardFilter} ratio={p.draft.newReviewRatio} label={balance} expanded/></span><span className={s.visuallyHidden}>{`${size === "all-due-today" ? c.allDueToday : formatUiCount(p.interfaceLanguage,size,messages.collections,"card")} · ${balance}`}</span></span>,
                <div className={s.sessionFields}>
                  <TrainingSessionSizePicker
                    approved
                    value={size}
                    onChange={(sessionSize) =>
                      p.onDraftChange((current) => ({
                        ...current,
                        sessionSize,
                      }))
                    }
                    label={b.sessionSize}
                    helpText={family === "meaning" ? [localizedField("trainingBuilderActions", "sessionSizeHelp")[p.interfaceLanguage],c.allDueHelp] : localizedField("trainingBuilderActions", "sessionSizeHelp")[p.interfaceLanguage]}
                    exercisesLabel={(count) =>
                      formatUiCount(p.interfaceLanguage,count,messages.collections,"card")
                    }
                    allDueLabel={c.allDueToday}
                    allAvailableTick={localizedField("trainingBuilderActions", "all")[p.interfaceLanguage]}
                    allDueHelp={c.allDueHelp}
                    allowAllDueToday={family === "meaning"}
                  />
                  <TrainingMixPicker
                    approved
                    cardFilter={p.draft.cardFilter}
                    ratio={p.draft.newReviewRatio}
                    onChange={p.onMixChange}
                    label={b.balanceLabel}
                    helpText={localizedField("trainingBuilderActions", "mixChoiceHelp")[p.interfaceLanguage]}
                    reviewsOnly={c.reviewsOnly}
                    newOnly={c.newOnly}
                    ratioLabel={ratioLabel}
                    help=""
                  />
                </div>,
              )}
            </div>
            {p.accountControls}
            {p.notice && <div className={s.notice}>{p.notice}</div>}
          </div>
        </div>
        {p.availability && (
          <div className={s.contentEnd}>
            <TrainingAvailabilityStrip
              state={p.availability}
              language={p.interfaceLanguage}
              onRetry={p.onAvailabilityRetry}
              alignBottom
            />
          </div>
        )}
      </div>
      <footer className={s.footer}>
        <div>
          <button
            type="button"
            className={`${s.primary} ${actions.primary}`}
            disabled={p.startDisabled}
            onClick={p.onStart}
          >
            <span className={s.startLabel}>{p.startLabel}</span>
          </button>
          {p.canSave && (
            <div className={s.saveActions}>
              {p.editing && p.onDelete && (
                <button
                  type="button"
                  className={s.delete}
                  aria-label={deleteLabel}
                  title={deleteLabel}
                  disabled={saving || p.deleteDisabled}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 size={16} />
                  <span>{deleteLabel}</span>
                </button>
              )}
              <div className={s.updateGroup}>
                <button
                  type="button"
                  className={s.secondary}
                  data-onboarding="save-training" aria-label={p.saveLabel} title={p.saveLabel}
                  disabled={saving || p.saveDisabled}
                  onClick={() => {
                    p.onBeginSave();
                    if (p.editing) void save();
                    else openName(false);
                  }}
                >
                  {p.hasUnsavedChanges && <span className={s.unsavedDot} role="status" aria-label={(localizedField("trainingBuilderActions", "unsaved"))[p.interfaceLanguage]} title={(localizedField("trainingBuilderActions", "unsaved"))[p.interfaceLanguage]} />}
                  <Save size={19} aria-hidden="true" />
                  <span className={s.saveText}>{p.saveLabel}</span>
                </button>
                {p.editing && p.onSaveAs && (
                  <details
                    open={saveMenuOpen}
                    className={s.saveMenu}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") closeSaveMenu();
                    }}
                    onBlur={(event) => {
                      if (
                        !event.currentTarget.contains(
                          event.relatedTarget as Node | null,
                        )
                      )
                        setSaveMenuOpen(false);
                    }}
                  >
                    <summary
                      ref={saveMenuTrigger}
                      aria-label={saveAsLabel}
                      aria-disabled={saving || p.saveDisabled}
                      onClick={(event) => {
                        event.preventDefault();
                        if (!saving && !p.saveDisabled) setSaveMenuOpen(open => !open);
                      }}
                    >
                      <ChevronDown size={16} />
                    </summary>
                    <div className={s.saveMenuPanel}>
                      <button
                        type="button"
                        disabled={saving || p.saveDisabled}
                        onClick={() => {
                          closeSaveMenu();
                          p.onBeginSave();
                          openName(true);
                        }}
                      >
                        {saveAsLabel}
                      </button>
                    </div>
                  </details>
                )}
              </div>
            </div>
          )}
        </div>
      </footer>
      {deleteOpen && (
        <DialogSurface
          className={s.dialog}
          lang={p.interfaceLanguage}
          aria-labelledby={`${uid}-delete-title`}
          onDismiss={() => {
            if (!saving) setDeleteOpen(false);
          }}
        >
          <h2 id={`${uid}-delete-title`}>{b.deleteTitle}</h2>
          <p className={s.help}>
            {formatUiMessage(b.deleteNotice, { name: p.name })}
          </p>
          {p.deletionChangesMain && <p className={s.help}>{b.nextMain}</p>}
          <div className={s.dialogActions}>
            <button
              type="button"
              className={s.secondary}
              autoFocus
              disabled={saving}
              onClick={() => setDeleteOpen(false)}
            >
              {b.cancel}
            </button>
            <button
              type="button"
              className={s.primary}
              disabled={saving || p.deleteDisabled}
              onClick={async () => {
                setSaving(true);
                try {
                  if (await p.onDelete?.()) setDeleteOpen(false);
                } finally {
                  setSaving(false);
                }
              }}
            >
              {deleteLabel}
            </button>
          </div>
        </DialogSurface>
      )}
      {(saveOpen || copyOpen) && (
        <DialogSurface
          className={s.dialog}
          aria-labelledby={`${uid}-save-title`}
          onDismiss={() => {
            if (saving) return;
            if (dialogName !== originalDialogName.current) setDiscardName(true);
            else closeName();
          }}
        >
          <h2 id={`${uid}-save-title`}>
            {copyOpen ? saveAsLabel : p.saveLabel}
          </h2>
          <label className={s.field}>
            {b.trainingName}
            <input
              autoFocus
              disabled={saving}
              className={s.input}
              data-onboarding="training-name" aria-label={b.trainingName}
              maxLength={160}
              value={dialogName}
              onChange={(event) => setDialogName(event.target.value)}
              placeholder={b.namePlaceholder}
            />
          </label>
          {p.saveNotice && (
            <p role="status" className={s.help}>
              {p.saveNotice}
            </p>
          )}
          <div className={s.dialogActions}>
            <button
              type="button"
              className={s.secondary}
              disabled={saving}
              onClick={closeName}
            >
              {b.cancel}
            </button>
            <button
              type="button"
              className={s.primary}
              disabled={
                saving || p.saveDisabled || (copyOpen && !dialogName.trim())
              }
              data-onboarding="confirm-training-save" onClick={() => void save()}
            >
              {copyOpen ? saveAsLabel : p.saveLabel}
            </button>
          </div>
        </DialogSurface>
      )}
      {confirmation && (
        <DialogSurface className={s.dialog} lang={p.interfaceLanguage}
          aria-labelledby={`${uid}-discard-title`} onDismiss={confirmation.keep}>
          <h2 id={`${uid}-discard-title`}>{discardCopy.discard}</h2>
          <div className={s.dialogActions}>
            <button type="button" className={s.secondary} autoFocus onClick={confirmation.keep}>
              {discardCopy.keep}
            </button>
            <button type="button" className={s.primary} onClick={confirmation.discard}>
              {discardCopy.discardYes}
            </button>
          </div>
        </DialogSurface>
      )}
    </div>
  );
}

function TrainingName({
  name,
  onChange,
  disabled,
  label,
}: {
  label: string;
  name: string;
  onChange: (name: string) => void;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState(false);
  useBackLayer(editing, () => setEditing(false));
  return (
    <div className={s.name}>
      {editing ? (
        <input
          aria-label={label}
          value={name}
          maxLength={160}
          disabled={disabled}
          autoFocus
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <>
          <h2>{name}</h2>
          <button
            type="button"
            aria-label={label}
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            <Pencil size={16} />
          </button>
        </>
      )}
    </div>
  );
}
