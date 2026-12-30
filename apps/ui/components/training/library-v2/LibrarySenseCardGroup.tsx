"use client";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import type { OwnNote } from "@/lib/collections/sharing/noteContract";
import type { WordListSummary, EntryLearningListMembership } from "@/lib/types";
import {AdditionalCardTranslationProvider,useAdditionalTranslationLanguage,useSourceOnlyTranslation} from "@/components/practice/article/AdditionalCardTranslation";
import {useMeaningLearningActions} from './useMeaningLearningActions';
import {MeaningLearningProgress} from '@/components/practice/MeaningLearningProgress';
import {meaningLearningStatus} from '../../../../../packages/shared/types/meaningLearningProgress';
import {getUiMessages} from '@/lib/uiMessages';
import { useWordDetailsClose } from "../WordDetailsHeader";

import { SheetDragRegion } from "@/components/practice/ui/SheetDragRegion";
import React from "react";
import { BookOpen, X, Check, Circle, CircleHelp } from "lucide-react";
import type { CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import {OwnNoteEditor} from '@/components/library/notes/OwnNoteEditor';
import { MeaningScene } from "@/components/training/v2/MeaningScene";
import { LibraryMeaningActions, type LibraryReviewReceipt } from "./LibraryMeaningActions";
import {ArticleTranslation,ArticleMeaningDetails} from "@/components/practice/article/ArticleContent";
import { SensePronunciation } from "@/components/practice/article/SensePronunciation";
import { RelationOrdinals, relationKey } from "@/components/practice/article/ArticleLayout";
import {ProductionArticleReading} from "@/components/practice/article/ProductionArticleReading";
import {ArticleWordForms,ArticleSenseRelations} from "@/components/practice/article/ArticleWordDetails";
import { ArticleLexicalDetails, type ExactLexicalRelationTarget } from "@/components/practice/article/ArticleLexicalDetails";
import {LibraryWordForms} from "@/components/practice/article/LibraryWordForms";
import {sharedLibraryForms, type LibraryFormScope} from "@/components/practice/article/libraryFormScope";
import {commonWordForms,wordFormDetail,lexicalRelationDetail} from "@/components/practice/article/wordDetailsPresentation";
import reading from "@/components/practice/article/articleContent.module.css";
import surfaces from "@/components/practice/article/articleSurfaces.module.css";
import chrome from "@/components/practice/article/senseChrome.module.css";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { CardTypeId } from "../../../../../packages/shared/types/platform";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import {
  ChevronIcon,
  IdiomIcon,
  LearningStateBadge,
  SenseCardHeaderAction,
  SenseCardTranslateIcon,
  SenseCardReveal,
  SenseCardHeadwordLockup,
  SenseSectionHeader,
  SenseCardScrollFade,
  senseCardScrollFadeHeight,
  SmallIcon,
  UsagePatternIcon,
} from "../SenseCardChrome";
import type {
  LibrarySenseCardGroupModel,
  LibrarySenseCardModel,
  LibrarySenseCardViewState,
  LibraryMutationCapability,
} from "./librarySenseCardModel";
import type { LibraryReferenceTarget } from "./LibrarySenseCardV2Session";
import {
  reconcileLibrarySenseCardViewState,
  librarySenseCardIdentity,
} from "./librarySenseCardModel";

export type CurrentCollectionPresentation = {
  name: string;
  membershipState: "loading" | "ready" | "failed";
  includedEntryIds: ReadonlySet<string>;
  editable: boolean;
  busy: boolean;
};
type Props = {
  currentCard?: CurrentTrainingCardContext;
  currentCardEntryId?: string;
  userId?: string;
  revealActiveMeaning?: boolean;
  model: LibrarySenseCardGroupModel;
  dictionaryIdInSummary?: string | null;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  translationLanguage?: string;
  busyIdentity?: string | null;
  actionsDisabled?: boolean;
  inlineGrading?: boolean;
  reviewButton?: boolean;
  savedReview?: LibraryReviewReceipt & { identity: string };
  activeTrainingEntryId?: string;
  headwordTrainingBlocked?: boolean;
  audioBusy?: boolean;
  onPlayAudio?: () => void;
  translationEnabled?: boolean;
  translationStates?: Record<string, "pending" | "failed">;
  collectionCounts?: Record<string, number>;
  currentCollection?: CurrentCollectionPresentation;
  onToggleCurrentCollection?: (meaning: LibrarySenseCardModel, included: boolean) => void;
  activeMeaningId?: string | null;
  onActiveMeaningChange?: (entryId: string) => void;
  onRequestTranslation?: (entryId: string, cardTypeId: CardTypeId) => void;
  recentCollections?: WordListSummary[];
  recentMemberships?: Record<string, EntryLearningListMembership[]>;
  recentMembershipReady?: boolean;
  onToggleRecentCollection?: (meaning: LibrarySenseCardModel, list: WordListSummary, included: boolean) => void;
  onOpenCollections?: (meaning: LibrarySenseCardModel) => void;
  onTrainNext?: (meaning: LibrarySenseCardModel) => void;
  onReport?: (meaning: LibrarySenseCardModel) => void;
  onEditPersonal?: () => void;
  onArchive?: (meaning: LibrarySenseCardModel) => void;
  onCopy?: (meaning: LibrarySenseCardModel) => void;
  onExclude?: (entryId:string) => void;
  onProgressChanged?: () => void | Promise<void>;
  onOwnNoteSaved?: (receipt: OwnNote) => void;
  exclusionDisabled?: boolean;
  reportableEntryIds?: ReadonlySet<string>;
  onFollowCrossReference?: (target: LibraryReferenceTarget, sourceMeaningId?: string) => void;
  onAction: (capability: LibraryMutationCapability) => void;
  /** Reserve reading space when a caller overlays a global action. */
  bottomOverlayReserve?: boolean;
};

export function LibrarySenseCardGroup({
  currentCard,
  currentCardEntryId,
  userId,
  revealActiveMeaning = true,
  model,
  dictionaryIdInSummary,
  interfaceLanguage,
  contentLanguage,
  translationLanguage,
  busyIdentity = null,
  actionsDisabled = false,
  inlineGrading = true,
  reviewButton = true,
  savedReview,
  activeTrainingEntryId,
  headwordTrainingBlocked = false,
  audioBusy = false,
  onPlayAudio,
  translationEnabled = false,
  translationStates = {},
  collectionCounts = {},
  currentCollection,
  onToggleCurrentCollection,
  activeMeaningId = null,
  onActiveMeaningChange,
  onRequestTranslation,
  recentCollections, recentMemberships, recentMembershipReady, onToggleRecentCollection,
  onOpenCollections,
  onTrainNext,
  onReport,
  onEditPersonal,
  onArchive,
  onCopy,
  onExclude,
  onProgressChanged,
  onOwnNoteSaved,
  exclusionDisabled,
  reportableEntryIds,
  onFollowCrossReference,
  onAction,
  bottomOverlayReserve = false,
}: Props) {
  const additionalLanguage = useAdditionalTranslationLanguage(contentLanguage);
  const sourceOnly = useSourceOnlyTranslation(contentLanguage);
  translationEnabled = translationEnabled || Boolean(additionalLanguage);
  const [viewState, setViewState] = React.useState<LibrarySenseCardViewState>(
    () => initialViewState(model, activeMeaningId, revealActiveMeaning),
  );
  const [formsOpen,setFormsOpen]=React.useState(false);
  const formsId=React.useId();
  const [formSense, setFormSense] = React.useState<string | null>(activeMeaningId);
  React.useEffect(() => setFormSense(activeMeaningId), [activeMeaningId, model.headword]);

  const ordinals = React.useMemo(() => {
    const result = new Map<string, number>();
    if (model.headwordGroupId) for (const meaning of model.meanings) {
      if (meaning.displayOrdinal != null) {
        result.set(relationKey(meaning.entryId, model.headwordGroupId), meaning.displayOrdinal);
      }
    }
    return result;
  }, [model.headwordGroupId, model.meanings]);

  const details = model.meanings.map(m => m.wordDetails);
  const commonForms = commonWordForms(details, model.formPartOfSpeech ?? " ");
  const headword = model.plainHeadword ?? model.headword;
  const shared = sharedLibraryForms(details, headword, model.senseCount);
  const formsKey = JSON.stringify([headword, commonForms, shared?.forms, model.meanings.map(m => m.entryId)]);
  React.useEffect(() => { setFormsOpen(false); }, [formsKey]);
  function formSenseLabel(meaning: LibrarySenseCardModel) {
    const primary = meaning.entryTranslation;
    const duplicate = model.meanings.some(other =>
      other.entryId !== meaning.entryId && other.entryTranslation === primary);
    return duplicate ? meaning.entryTranslationAlternatives?.[0] ?? primary : primary;
  }
  function sharedSection(part: "summary" | "body") {
    if (!shared && !commonForms) return null;
    const props = {headword, interfaceLanguage, contentLanguage, part, open: formsOpen,
      onToggle: () => {
        // The summary stays pinned while the table lives above the scrolled meanings.
        if (!formsOpen && scrollRef.current) scrollRef.current.scrollTop = 0;
        setFormsOpen(v => !v);
      }, id: formsId};
    return <div data-shared-forms={part}><ProductionArticleReading>
      {shared ? <LibraryWordForms scope={shared} {...props}
        translationLanguage={translationsVisible ? translationLanguage : undefined}
        senseId={formSense} onSenseChange={setFormSense}
        senses={model.meanings.map(m => ({id: m.entryId, label: formSenseLabel(m),
          ordinal: m.displayOrdinal, variants: m.wordDetails?.lexical?.variants ?? []}))}/> : <ArticleWordForms detail={commonForms} {...props}/>}
    </ProductionArticleReading></div>;
  }
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = React.useState({
    top: true,
    bottom: true,
  });
  const meaningById = new Map(
    model.meanings.map((meaning) => [meaning.entryId, meaning]),
  );
  const activeMeaningScrollKey = activeMeaningId && revealActiveMeaning
    ? `${activeMeaningId}\u0000${model.meanings
        .map((meaning) => meaning.entryId)
        .join("\u0000")}`
    : null;
  const lastScrolledMeaningKey = React.useRef<string | null>(null);

  React.useEffect(() => {
    setViewState((current) => {
      const next = reconcileLibrarySenseCardViewState(current, model.meanings);
      if (!revealActiveMeaning) return collapsedViewState(next);
      // A slow lookup may arrive after the sheet. Do not also expand its first
      // meaning by default when a different training meaning is selected.
      if (activeMeaningId) for (const identity of Object.keys(next)) {
        if (!current[identity]) next[identity] = { ...next[identity], expanded: false };
      }
      const activeMeaning = activeMeaningId && revealActiveMeaning
        ? model.meanings.find((meaning) => meaning.entryId === activeMeaningId)
        : null;
      if (!activeMeaning) return next;
      const identity = librarySenseCardIdentity(
        activeMeaning.entryId,
        activeMeaning.cardTypeId,
      );
      return {
        ...next,
        [identity]: { ...next[identity], expanded: true },
      };
    });
  }, [activeMeaningId, model.meanings, revealActiveMeaning]);

  const updateEntry = (
    identity: string,
    update: (
      current: LibrarySenseCardViewState[string],
    ) => LibrarySenseCardViewState[string],
  ) => {
    setViewState((current) => ({
      ...current,
      [identity]: update(
        current[identity] ?? {
          expanded: false,
          translationVisible: false,
        },
      ),
    }));
  };

  const updateScrollEdges = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    setScrollEdges({
      top: node.scrollTop <= 2,
      bottom: node.scrollTop + node.clientHeight >= node.scrollHeight - 2,
    });
  }, []);

  React.useEffect(() => {
    if (
      !activeMeaningScrollKey ||
      lastScrolledMeaningKey.current === activeMeaningScrollKey
    ) {
      return;
    }
    lastScrolledMeaningKey.current = activeMeaningScrollKey;
    const node = scrollRef.current;
    if (!node || !activeMeaningId) return;
    const target = Array.from(
      node.querySelectorAll<HTMLElement>("[data-entry-id]"),
    ).find((candidate) => candidate.dataset.entryId === activeMeaningId);
    if (!target) return;
    const nodeRect = node.getBoundingClientRect();
    const fadeHeight = Math.min(senseCardScrollFadeHeight, node.clientHeight / 4);
    const targetRect = target.getBoundingClientRect();
    const leadRect = (
      target.querySelector<HTMLElement>("[data-meaning-lead]") ?? target
    ).getBoundingClientRect();
    if (
      leadRect.top < nodeRect.top + fadeHeight ||
      leadRect.bottom > nodeRect.bottom - fadeHeight
    ) {
      // Open at the beginning, not at the bottom of a card taller than the
      // viewport. Keep the first line below the pinned top fade.
      node.scrollTop += targetRect.top - nodeRect.top - fadeHeight;
    }
    updateScrollEdges();
  }, [activeMeaningId, activeMeaningScrollKey, updateScrollEdges]);

  React.useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    updateScrollEdges();
    node.addEventListener("scroll", updateScrollEdges, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateScrollEdges);
    observer?.observe(node);
    return () => {
      node.removeEventListener("scroll", updateScrollEdges);
      observer?.disconnect();
    };
  }, [model, updateScrollEdges, viewState]);

  const closeDetails = useWordDetailsClose();
  const translationsVisible = model.meanings.every((meaning) => {
    const identity = librarySenseCardIdentity(
      meaning.entryId,
      meaning.cardTypeId,
    );
    return viewState[identity]?.translationVisible;
  });

  const toggleGroupTranslation = () => {
    const nextVisible = !translationsVisible;
    setViewState((current) =>
      Object.fromEntries(
        model.meanings.map((meaning) => {
          const identity = librarySenseCardIdentity(
            meaning.entryId,
            meaning.cardTypeId,
          );
          return [
            identity,
            {
              ...(current[identity] ?? {
                expanded: false,
                translationVisible: false,
              }),
              translationVisible: nextVisible,
            },
          ];
        }),
      ),
    );
    if (!nextVisible) return;
    for (const meaning of model.meanings) {
      if (meaning.translationNeedsPreparation) {
        onRequestTranslation?.(meaning.entryId, meaning.cardTypeId);
      }
    }
  };

  return (
    <section
      data-testid="library-sense-card-group"
      className={`relative flex h-full flex-col overflow-hidden [container-type:inline-size] ${surfaces.group}`}
    >
      <SheetDragRegion tabIndex={0} aria-label={model.headword}
        className={`shrink-0 px-4 pb-5 pt-4 sm:px-7 ${surfaces.header}`}>
        <SenseCardHeadwordLockup
          article={model.article}
          headword={model.headword}
          plainHeadword={model.plainHeadword}
          variant={"article"}
          partOfSpeech={model.partOfSpeech}
          coreVocabularyLabel={model.coreVocabularyLabel}
          dictionaryLabel={model.dictionaryName}
          dictionaryInSummary={!model.isOwnPersonal && Boolean(dictionaryIdInSummary && dictionaryIdInSummary === model.dictionaryId)}
          tone="light"
          headerActions={
            (
              <>
                {(
                  <SenseCardHeaderAction
                    label={platformV2Message(
                      interfaceLanguage,
                      "senseCard.audio.play",
                    )}
                    disabled={audioBusy || !onPlayAudio || !model.audioCapability}
                    onClick={() => onPlayAudio?.()}
                  >
                    <AudioIcon />
                  </SenseCardHeaderAction>
                )}
                {!sourceOnly && (
                  <SenseCardHeaderAction
                    label={platformV2Message(
                      interfaceLanguage,
                      translationEnabled ? "senseCard.translation.request" : "senseCard.translation.disabled",
                    )}
                    disabled={!translationEnabled}
                    accent
                    pressed={translationsVisible}
                    pending={translationsVisible && Object.values(translationStates).some(status => status === "pending")}
                    onClick={toggleGroupTranslation}
                  >
                    <SenseCardTranslateIcon />
                  </SenseCardHeaderAction>
                )}
                {closeDetails && <span data-card-header-close="" data-onboarding="details-close" className={surfaces.closeAction}><SenseCardHeaderAction
                  label={platformV2Message(interfaceLanguage,"common.close")} onClick={closeDetails}>
                  <X size={18} aria-hidden="true" />
                </SenseCardHeaderAction></span>}
              </>
            )
          }
        />
        {sharedSection("summary")}
      </SheetDragRegion>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          data-testid="library-sense-card-scroll-region"
          role="region"
          aria-label={platformV2Message(interfaceLanguage, "senseCard.wordDetails.open")}
          tabIndex={0}
          className={`${surfaces.readingRegion} h-full overflow-y-auto overscroll-contain px-3 sm:px-5 ${bottomOverlayReserve ? "pb-16" : "pb-4"}`}
        >
          {!shared?.usage && sharedSection("body")}
          <RelationOrdinals.Provider value={ordinals}>
          <div className="space-y-3">
            {model.presentations.map((presentation) => {
              if (presentation.kind === "cross-reference") {
                const reference = presentation.reference;
                return (
                  <article
                    key={reference.crossReferenceId}
                    data-testid={`library-cross-reference-${reference.crossReferenceId}`}
                    data-entry-id={reference.crossReferenceId}
                    data-lexical-match={reference.matchEvidence?.kind}
                    className={`relative px-5 py-5 ${surfaces.card}`}
                  >
                    {reference.displayOrdinal != null ? (
                      <span className={`absolute -left-px -top-px flex h-5 w-5 -translate-x-[18%] -translate-y-[18%] items-center justify-center ${surfaces.ordinal}`}>
                        {reference.displayOrdinal}
                      </span>
                    ) : null}
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      {reference.label}
                    </p>
                    <p className="mt-1 font-sense-serif text-2xl text-slate-900 dark:text-slate-100">
                      {reference.text}
                    </p>
                    <MatchedForm interfaceLanguage={interfaceLanguage} evidence={reference.matchEvidence} />
                    <button
                      type="button"
                      aria-label={reference.followLabel}
                      onClick={() =>
                        onFollowCrossReference?.({
                          query: reference.targetQuery,
                          sourceDictionaryId: reference.sourceDictionaryId,
                          targetHeadwordGroupId:
                            reference.targetHeadwordGroupId,
                          targetEntryId: reference.targetEntryId,
                        })
                      }
                      className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                    >
                      {reference.followLabel}
                    </button>
                  </article>
                );
              }
              const meaning =
                meaningById.get(presentation.meaning.entryId) ??
                presentation.meaning;
              const identity = librarySenseCardIdentity(
                meaning.entryId,
                meaning.cardTypeId,
              );
              return (
                <MeaningCard
                  key={identity}
                  reviewButton={reviewButton}
                  savedReview={savedReview?.identity === identity ? savedReview : undefined}
                  currentCard={meaning.entryId === currentCardEntryId ? currentCard : undefined}
                  meaning={inlineGrading ? meaning : {...meaning, reviewCapabilities: []}}
                  activeTraining={meaning.entryId === activeTrainingEntryId}
                  headwordTrainingBlocked={headwordTrainingBlocked}
                  showSenseForms={!commonForms}
                  sharedForms={shared}
                  formPartOfSpeech={model.formPartOfSpeech}
                  headword={model.plainHeadword ?? model.headword}
                  contentLanguage={contentLanguage}
                  translationLanguage={translationLanguage}
                  groupPartOfSpeech={model.partOfSpeech}
                  state={
                    viewState[identity] ?? {
                      expanded: false,
                      translationVisible: false,
                    }
                  }
                  interfaceLanguage={interfaceLanguage}
                  busy={actionsDisabled || Boolean(busyIdentity)}
                  translationState={translationStates[identity] ?? null}
                  collectionCount={collectionCounts[meaning.entryId] ?? 0}
                  currentCollection={currentCollection}
                  onToggleCurrentCollection={onToggleCurrentCollection}
                  onToggleExpanded={() =>
                    updateEntry(identity, (current) => ({
                      ...current,
                      expanded: !current.expanded,
                    }))
                  }
                  onFollowPersonalReference={onFollowCrossReference ? (query,targetEntryId) =>
                    onFollowCrossReference({query,targetEntryId,targetHeadwordGroupId:null,sourceDictionaryId:model.dictionaryId ?? ""}) : undefined}
                  onFollowLexicalRelation={onFollowCrossReference ? target => onFollowCrossReference({
                    query: target.text,
                    sourceDictionaryId: model.dictionaryId ?? "",
                    targetEntryId: target.targetEntryId,
                    targetHeadwordGroupId: target.targetHeadwordGroupId,
                  }, meaning.entryId) : undefined}
                  onActiveMeaningChange={onActiveMeaningChange}
                  onRetryTranslation={() =>
                    onRequestTranslation?.(meaning.entryId, meaning.cardTypeId)
                  }
                  recentCollections={recentCollections} recentMemberships={recentMemberships} recentMembershipReady={recentMembershipReady} onToggleRecentCollection={onToggleRecentCollection}
                  onOpenCollections={onOpenCollections}
                  onTrainNext={onTrainNext}
                  onReport={onReport}
                  onEditPersonal={onEditPersonal}
                  onArchive={onArchive}
                  onCopy={onCopy}
                  userId={userId} onExclude={onExclude} onProgressChanged={onProgressChanged} onOwnNoteSaved={onOwnNoteSaved}
                  exclusionDisabled={exclusionDisabled}
                  reportableEntryIds={reportableEntryIds}
                  onAction={(capability) => {
                    if (meaning.referenceOnly || capability.target.entryId === activeTrainingEntryId) return;
                    onActiveMeaningChange?.(capability.target.entryId);
                    onAction(capability);
                  }}
                />
              );
            })}
          </div>
          </RelationOrdinals.Provider>
          {shared?.usage && sharedSection("body")}
        </div>
        {!scrollEdges.top ? <SenseCardScrollFade edge="top" /> : null}
        {!scrollEdges.bottom ? <SenseCardScrollFade edge="bottom" /> : null}
      </div>
    </section>
  );
}

function MeaningCard(props: React.ComponentProps<typeof MeaningCardBody>) {
  return <AdditionalCardTranslationProvider currentCard={props.currentCard} entryId={props.meaning.entryId} contentLanguage={props.contentLanguage} visible={props.state.translationVisible}><MeaningCardBody {...props}/></AdditionalCardTranslationProvider>;
}

function MeaningCardBody({
  meaning,
  reviewButton,
  savedReview,
  userId,
  showSenseForms,
  sharedForms,
  formPartOfSpeech,
  headword,
  groupPartOfSpeech,
  state,
  interfaceLanguage,
  activeTraining = false,
  headwordTrainingBlocked = false,
  contentLanguage,
  translationLanguage,
  busy,
  translationState,
  collectionCount,
  currentCollection,
  onToggleCurrentCollection,
  onToggleExpanded,
  onFollowPersonalReference,
  onFollowLexicalRelation,
  onActiveMeaningChange,
  onRetryTranslation,
  recentCollections, recentMemberships, recentMembershipReady, onToggleRecentCollection,
  onOpenCollections,
  onTrainNext,
  onReport,
  onEditPersonal,
  onArchive,
  onCopy,
  onExclude,
  onProgressChanged,
  onOwnNoteSaved,
  exclusionDisabled,
  reportableEntryIds,
  onAction,
}: {
  currentCard?: CurrentTrainingCardContext;
  activeTraining?: boolean;
  headwordTrainingBlocked?: boolean;
  meaning: LibrarySenseCardModel;
  reviewButton: boolean;
  savedReview?: LibraryReviewReceipt;
  userId?:string;
  headword:string;
  showSenseForms?:boolean;
  sharedForms?: LibraryFormScope;
  formPartOfSpeech?:string;
  groupPartOfSpeech: string | null;
  state: LibrarySenseCardViewState[string];
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  translationLanguage?: string;
  busy: boolean;
  translationState: "pending" | "failed" | null;
  collectionCount: number;
  currentCollection?: CurrentCollectionPresentation;
  onToggleCurrentCollection?: (meaning: LibrarySenseCardModel, included: boolean) => void;
  onToggleExpanded: () => void;
  onFollowPersonalReference?: (text:string, entryId:string)=>void;
  onFollowLexicalRelation?: (target: ExactLexicalRelationTarget) => void;
  onActiveMeaningChange?: (entryId: string) => void;
  onRetryTranslation: () => void;
  recentCollections?: WordListSummary[];
  recentMemberships?: Record<string, EntryLearningListMembership[]>;
  recentMembershipReady?: boolean;
  onToggleRecentCollection?: (meaning: LibrarySenseCardModel, list: WordListSummary, included: boolean) => void;
  onOpenCollections?: (meaning: LibrarySenseCardModel) => void;
  onTrainNext?: (meaning: LibrarySenseCardModel) => void;
  onReport?: (meaning: LibrarySenseCardModel) => void;
  onEditPersonal?: () => void;
  onArchive?: (meaning: LibrarySenseCardModel) => void;
  onCopy?: (meaning: LibrarySenseCardModel) => void;
  onExclude?: (entryId:string) => void;
  onProgressChanged?: () => void | Promise<void>;
  onOwnNoteSaved?: (receipt: OwnNote) => void;
  exclusionDisabled?: boolean;
  reportableEntryIds?: ReadonlySet<string>;
  onAction: (capability: LibraryMutationCapability) => void;
}) {
  const t = (key: string, variables?: Record<string, string | number>) =>
    platformV2Message(interfaceLanguage, key, variables);
  const activateCard = (event: React.MouseEvent<HTMLElement>) => {
    if (window.getSelection()?.toString()) return;
    if ((event.target as Element).closest("button, a, input, select, textarea, [role='button']")) return;
    if (state.expanded && !(event.target as Element).closest("[data-meaning-lead]")) return;
    onActiveMeaningChange?.(meaning.entryId);
    onToggleExpanded();
  };
  const [formsOpen,setFormsOpen]=React.useState(false);
  const formsId=React.useId();
  const senseForms=wordFormDetail(meaning.wordDetails,formPartOfSpeech??" ");
  if (senseForms && sharedForms?.forms.plural) {
    senseForms.forms = senseForms.forms.filter(form => form.label !== "Plural");
  }

  const [progressOpen,setProgressOpen]=React.useState(false);
  const [noteOpen,setNoteOpen]=React.useState(false);
  const cardRef=React.useRef<HTMLElement>(null);
  const noteTrigger=React.useRef<HTMLElement|null>(null);
  const editOwnNote=userId && process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true' ? ()=>{
    noteTrigger.current=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setNoteOpen(true);
  } : undefined;
  const closeOwnNote=()=>{
    setNoteOpen(false);
    requestAnimationFrame(()=>{
      const trigger=noteTrigger.current;
      const target=trigger?.isConnected ? trigger : cardRef.current?.querySelector<HTMLButtonElement>('[data-note-origin="own"] button');
      target?.focus({preventScroll:true});
    });
  };
  const canLearn = !meaning.referenceOnly;
  const unitHeadword = meaning.wordDetails?.lexical?.unitHeadword;
  const actions=useMeaningLearningActions(meaning.entryId,canLearn ? userId : undefined,meaning.meaningProgress,onProgressChanged,{active:activeTraining,headword:headwordTrainingBlocked});
  const exclude = canLearn && (onExclude || userId) ? () => {
    if (activeTraining || headwordTrainingBlocked) return;
    if (onExclude) onExclude(meaning.entryId);
    else void actions.exclude();
  } : undefined;
  const statusLabel=meaning.meaningProgress ? getUiMessages(interfaceLanguage).learningProgress[meaningLearningStatus(meaning.meaningProgress)] : null;
  const fallbackStatusLabel = meaning.undoKnown
    ? t("senseCard.known.marked")
    : meaning.schedulerPhase === "learning" || meaning.schedulerPhase === "reviewing"
      ? getUiMessages(interfaceLanguage).learningProgress[meaning.schedulerPhase]
      : meaning.schedulerPhase === "hidden" || meaning.schedulerPhase === "frozen"
        ? t(`senseCard.state.${meaning.schedulerPhase}`)
        : meaning.schedulerPhase === null
          ? t("senseCard.state.unavailable")
          : t("senseCard.state.new");
  const membershipKnown = currentCollection?.membershipState === "ready";
  const included = membershipKnown ? currentCollection.includedEntryIds.has(meaning.entryId) : null;
  const collectionMarker = !currentCollection ? null : {
    label: t(included === true ? "senseCard.collections.inCurrent" : included === false ? "senseCard.collections.notInCurrent" :
      currentCollection.membershipState === "loading" ? "senseCard.collections.checkingCurrent" : "senseCard.collections.unknownCurrent"),
    Icon: included === true ? Check : included === false ? Circle : CircleHelp,
  };
  const exposure = <LearningStateBadge label={statusLabel ?? fallbackStatusLabel} tone="light" />;
  const hasVisibleLeadTranslation =
    state.translationVisible &&
    Boolean(meaning.entryTranslation || meaning.definition?.translation);

  return (
    <article
      ref={cardRef}
      data-testid={`library-sense-card-${meaning.entryId}`}
      data-entry-id={meaning.entryId}
      data-reference-only={meaning.referenceOnly || undefined}
      data-lexical-match={meaning.matchEvidence?.kind}
      data-expanded={state.expanded ? "true" : "false"}
      data-current-collection={currentCollection ? included === null ? "unknown" : included ? "included" : "excluded" : undefined}
      onClick={activateCard}
      className={`relative px-[clamp(1rem,4cqw,1.25rem)] outline-none transition-[padding,border-color,box-shadow] duration-300 ease-out motion-reduce:transition-none ${surfaces.card} ${included === false ? surfaces.outsideCollection : ""} ${
        state.expanded ? "pb-3 pt-4" : "py-2.5"
      }`}
    >
      {collectionMarker && currentCollection ? <span className={surfaces.frameMembership}
        title={t("senseCard.collections.currentContext", { name: currentCollection.name })}>
        {currentCollection.membershipState === "loading" ? <ReadPlaceholder inline label={collectionMarker.label}/> : <><collectionMarker.Icon size={13} aria-hidden="true"/>{collectionMarker.label}</>}
      </span> : null}
      <span className={surfaces.frameExposure}>{canLearn
        ? <button type="button" data-testid="meaning-learning-progress-trigger" className={surfaces.statusAction} aria-haspopup="dialog" onClick={event=>{event.stopPropagation();setProgressOpen(true);}}>{exposure}</button>
        : <LearningStateBadge label={t("features.dictionaryMorphology.referenceOnly")} tone="light" />}
      </span>
      {canLearn && progressOpen && <MeaningLearningProgress learningActionsBlocked={activeTraining} headwordActionsBlocked={headwordTrainingBlocked} entryId={meaning.entryId} language={interfaceLanguage} onClose={()=>setProgressOpen(false)} onChanged={onProgressChanged}/>}
      {meaning.displayOrdinal != null ? (
        <span className={`absolute -left-px -top-px flex h-5 w-5 -translate-x-[18%] -translate-y-[18%] items-center justify-center ${surfaces.ordinal}`}>
          {meaning.displayOrdinal}
        </span>
      ) : null}

      <div>
        <div
          data-testid="library-sense-card-lead"
          data-meaning-lead
          className="flow-root"
        >
          <div
            className="float-right ml-3 flex items-center gap-2"
            data-testid="sense-card-top-actions"
          >
            {null}
            <button
              type="button"
              aria-label={t(
                state.expanded ? "senseCard.collapse" : "senseCard.expand",
              )}
              aria-expanded={state.expanded}
              onClick={(event) => {
                event.stopPropagation();
                onActiveMeaningChange?.(meaning.entryId);
                onToggleExpanded();
              }}
              className={chrome.toggle}
            >
              <ChevronIcon
                className="h-3.5 w-3.5"
                direction={state.expanded ? "up" : "down"}
              />
            </button>
          </div>
          <div className="min-w-0">
            {<ProductionArticleReading>
              {unitHeadword && unitHeadword !== headword && <p className={reading.usagePattern} lang={contentLanguage} dir="auto">
                {unitHeadword}
              </p>}
              <SensePronunciation details={meaning.wordDetails} language={contentLanguage} />
              <ArticleTranslation translationKey="entry" literalText={meaning.entryLiteralTranslation ?? null} text={[meaning.entryTranslation,...meaning.entryTranslationAlternatives].filter(Boolean).join(" · ")} visible={state.translationVisible} pending={translationState === "pending"} failed={translationState === "failed"} onRetry={onRetryTranslation} interfaceLanguage={interfaceLanguage} emphasis language={translationLanguage}/>
              <p className={reading.definitionText} lang={contentLanguage}>{meaning.definition?.text??"—"}</p>
              <MatchedForm interfaceLanguage={interfaceLanguage} evidence={meaning.matchEvidence} />
              <ArticleTranslation translationKey={meaning.definition?.contentNodeId} sourceTextFingerprint={meaning.definition?.sourceTextFingerprint} text={meaning.definition?.translation} pending={Boolean(meaning.definition) && translationState === "pending"} failed={Boolean(meaning.definition) && translationState === "failed"} onRetry={onRetryTranslation} interfaceLanguage={interfaceLanguage} multiline visible={state.translationVisible} language={translationLanguage}/>
            </ProductionArticleReading>}

          </div>
        </div>
        {null}

        {meaning.partOfSpeech && meaning.partOfSpeech !== groupPartOfSpeech ? (
          <div className="mt-2 inline-flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {meaning.partOfSpeech}
          </div>
        ) : null}


        <SenseCardReveal
          open={state.expanded}
          expandedClassName={"mt-0"}
        >
          <div onClick={(event) => event.stopPropagation()}>
            {state.expanded && meaning.illustration && <MeaningScene scene={meaning.illustration} visibleDefinition={meaning.definition} />}
            {onFollowPersonalReference && meaning.personalReferences?.map((reference,i) =>
              <button type="button" className={surfaces.statusAction} key={reference.targetEntryId+":"+i} onClick={()=>onFollowPersonalReference(reference.text, reference.targetEntryId)}>
                <BookOpen size={14} aria-hidden="true"/> {reference.text}
              </button>)}
            <ProductionArticleReading>
              <ArticleSenseRelations relation={lexicalRelationDetail(meaning.wordDetails,translationLanguage)} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage} translationVisible={state.translationVisible} translationPending={translationState === "pending"} translationFailed={translationState === "failed"} onRetryTranslation={onRetryTranslation}/>
              {showSenseForms && senseForms && <>
                <ArticleWordForms detail={senseForms} headword={headword} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} part="summary" open={formsOpen} onToggle={()=>setFormsOpen(v=>!v)} id={formsId}/>
                <ArticleWordForms detail={senseForms} headword={headword} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} part="body" open={formsOpen} onToggle={()=>setFormsOpen(v=>!v)} id={formsId}/>
              </>}
              <ArticleLexicalDetails library sharedForms={sharedForms} translationVisible={state.translationVisible} translationLanguage={translationLanguage}
                wordDetails={meaning.wordDetails} headword={headword} meaning={meaning.definition?.text} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} onFollowRelation={onFollowLexicalRelation} />
              <ArticleMeaningDetails definition={meaning.definition} details={meaning.details} onEditOwnNote={editOwnNote} noteMaterial={noteOpen ? meaning.noteMaterial?.filter(note=>!note.isOwn) : meaning.noteMaterial} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage} translationVisible={state.translationVisible} translationPending={translationState === "pending"} translationFailed={translationState === "failed"} onRetryTranslation={onRetryTranslation}/>
              {noteOpen && userId && <OwnNoteEditor key={`${userId}:${meaning.entryId}`} userId={userId} entryId={meaning.entryId} locale={interfaceLanguage} onClose={closeOwnNote} onSaved={receipt=>{closeOwnNote();if(onOwnNoteSaved)onOwnNoteSaved(receipt);else void onProgressChanged?.();}}/>}
            </ProductionArticleReading>


            {(
              <LibraryMeaningActions reviewButton={reviewButton} savedReview={savedReview} activeTraining={activeTraining} headwordTrainingBlocked={headwordTrainingBlocked} meaning={meaning} language={interfaceLanguage} busy={busy||actions.busy} collectionCount={collectionCount}
                onEditNote={editOwnNote}
                onCopy={onCopy ? () => onCopy(meaning) : undefined}
                onEditPersonal={meaning.canEditPersonal ? onEditPersonal : undefined}
                onArchive={onArchive ? () => onArchive(meaning) : undefined}
                onAction={onAction}
                onProgress={canLearn ? () => setProgressOpen(true) : undefined}
                onResume={canLearn && userId ? ()=>void actions.resume() : undefined}
                onExclude={exclude} exclusionDisabled={exclusionDisabled||Boolean(meaning.meaningProgress?.exclusionId)}
                currentCollection={currentCollection?.editable && onToggleCurrentCollection ? {
                  name: currentCollection.name,
                  included,
                  busy: currentCollection.busy,
                  onToggle: () => { if (included !== null) onToggleCurrentCollection(meaning, included); },
                } : undefined}
                recentCollections={recentCollections?.map(list => ({id:list.id,name:list.name,included:(recentMemberships?.[meaning.entryId] ?? []).some(item => item.listId === list.id && item.listType === "user"),disabled:!recentMembershipReady,onToggle:(included:boolean)=>onToggleRecentCollection?.(meaning,list,included)}))}
                onCollections={onOpenCollections ? () => { onActiveMeaningChange?.(meaning.entryId); onOpenCollections(meaning); } : undefined}
                onTrainNext={canLearn && onTrainNext ? () => { onActiveMeaningChange?.(meaning.entryId); onTrainNext(meaning); } : undefined}
              onReport={onReport && reportableEntryIds?.has(meaning.entryId) ? () => onReport(meaning) : undefined}
              />
            )}
            {actions.failed&&<p role="alert">{getUiMessages(interfaceLanguage).trainingSession.exclusion.failed}</p>}

          </div>
        </SenseCardReveal>
      </div>
    </article>
  );
}

function MatchedForm({ evidence, interfaceLanguage }: {
  evidence: LibrarySenseCardModel["matchEvidence"];
  interfaceLanguage: OnboardingLanguage;
}) {
  if (evidence?.kind !== "lemma-or-inflection") return null;
  return <p className={reading.explanation}>
    {platformV2Message(interfaceLanguage, "features.dictionaryMorphology.matchedForm", { form: evidence.text })}
  </p>;
}

function NestedContent({
  item,
  translationVisible,
}: {
  item: LibrarySenseCardModel["details"][number];
  translationVisible: boolean;
}) {
  return (
    <div
      data-content-kind={item.kind}
      data-content-node-id={item.contentNodeId}
      data-parent-content-node-id={item.parentContentNodeId ?? undefined}
    >
      <ContentText
        item={item}
        translationVisible={translationVisible}
      />
      {item.children.length ? (
        <div className="mt-2 space-y-2 pl-4">
          {item.children.map((child) => (
            <NestedContent
              key={child.contentNodeId}
              item={child}
              translationVisible={translationVisible}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ContentText({
  item,
  translationVisible,
}: {
  item: LibrarySenseCardModel["details"][number];
  translationVisible: boolean;
}) {
  const presentation = contentPresentation[item.kind];
  return (
    <div className={`pl-3 ${presentation.borderClassName}`}>
      <div className="flex items-start gap-2">
        <p className={`min-w-0 flex-1 ${presentation.textClassName}`}>
          {item.text}
        </p>
      </div>
      {item.translation ? (
        <SenseCardReveal open={translationVisible}>
          <p className="mt-1 text-[length:var(--reading-translation-size,13px)] leading-[var(--reading-translation-leading,1.35)] text-slate-500 dark:text-slate-400">
            {item.translation}
          </p>
        </SenseCardReveal>
      ) : null}
    </div>
  );
}

function ContentSectionHeader({
  label,
  sectionGroup,
  count,
}: {
  label: string;
  sectionGroup: string;
  count: number;
}) {
  const Icon =
    sectionGroup === "usage"
      ? UsagePatternIcon
      : sectionGroup === "examples"
        ? ListIcon
        : sectionGroup === "idioms"
          ? IdiomIcon
          : null;
  return (
    <div data-section-icon={Icon ? sectionGroup : undefined} className="mb-2">
      <SenseSectionHeader
        label={label}
        icon={Icon ? <Icon className="h-3 w-3" /> : undefined}
        count={count > 1 ? count : undefined}
        tone="light"
      />
    </div>
  );
}

function initialViewState(
  model: LibrarySenseCardGroupModel,
  activeMeaningId: string | null = null,
  revealActiveMeaning = true,
): LibrarySenseCardViewState {
  const state = reconcileLibrarySenseCardViewState({}, model.meanings);
  if (!revealActiveMeaning) return collapsedViewState(state);
  if (!activeMeaningId) return state;
  const meaning = model.meanings.find(
    (candidate) => candidate.entryId === activeMeaningId,
  );
  if (!meaning) return state;
  return {
    ...Object.fromEntries(
      model.meanings.map((candidate) => {
        const identity = librarySenseCardIdentity(
          candidate.entryId,
          candidate.cardTypeId,
        );
        return [
          identity,
          {
            ...state[identity],
            expanded: candidate.entryId === meaning.entryId,
          },
        ];
      }),
    ),
  };
}

function collapsedViewState(state: LibrarySenseCardViewState): LibrarySenseCardViewState {
  return Object.fromEntries(Object.entries(state).map(([identity, value]) => [
    identity, { ...value, expanded: false },
  ]));
}

const contentPresentation: Record<
  LibrarySenseCardModel["details"][number]["kind"],
  {
    sectionGroup: string;
    labelKey: string | null;
    borderClassName: string;
    textClassName: string;
  }
> = {
  definition: {
    sectionGroup: "definition",
    labelKey: "senseCard.sections.definition",
    borderClassName: "border-l-[3px] border-slate-400",
    textClassName:
      "text-[length:var(--reading-body-size,16px)] leading-[var(--reading-body-leading,1.15)] text-slate-700 dark:text-slate-200",
  },
  "usage-pattern": {
    sectionGroup: "usage",
    labelKey: "senseCard.sections.usagePattern",
    borderClassName: "border-l-[3px] border-slate-400",
    textClassName:
      "font-sense-serif text-[length:var(--reading-literary-size,16px)] italic leading-[var(--reading-literary-leading,1.4)] text-slate-700 dark:text-slate-200",
  },
  example: {
    sectionGroup: "examples",
    labelKey: "senseCard.sections.examples",
    borderClassName: "border-l-[3px] border-indigo-400",
    textClassName:
      "font-sense-serif text-[length:var(--reading-literary-size,16px)] italic leading-[var(--reading-literary-leading,1.4)] text-slate-700 dark:text-slate-200",
  },
  idiom: {
    sectionGroup: "idioms",
    labelKey: "senseCard.sections.idioms",
    borderClassName: "border-l-[3px] border-amber-400",
    textClassName:
      "font-sense-serif text-[length:var(--reading-literary-size,16px)] italic leading-[var(--reading-literary-leading,1.4)] text-slate-700 dark:text-slate-200",
  },
  "idiom-explanation": {
    sectionGroup: "idioms",
    labelKey: null,
    borderClassName: "border-l-[3px] border-amber-300",
    textClassName:
      "text-[length:var(--reading-nested-size,13px)] leading-[var(--reading-nested-leading,1.35)] text-slate-600 dark:text-slate-300",
  },
  "usage-note": {
    sectionGroup: "notes",
    labelKey: "senseCard.sections.notes",
    borderClassName: "border-l-[3px] border-slate-400",
    textClassName:
      "text-[length:var(--reading-nested-size,13px)] leading-[var(--reading-nested-leading,1.35)] text-slate-600 dark:text-slate-300",
  },
};

const contentSectionOrder: Record<
  LibrarySenseCardModel["details"][number]["kind"],
  number
> = {
  definition: 0,
  "usage-pattern": 1,
  example: 2,
  idiom: 3,
  "idiom-explanation": 3,
  "usage-note": 4,
};

function orderMeaningDetails(
  details: LibrarySenseCardModel["details"],
): LibrarySenseCardModel["details"] {
  return details
    .map((item, sourceIndex) => ({ item, sourceIndex }))
    .sort(
      (left, right) =>
        contentSectionOrder[left.item.kind] -
          contentSectionOrder[right.item.kind] ||
        left.sourceIndex - right.sourceIndex,
    )
    .map(({ item }) => item);
}

function AudioIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M11 5 6.5 9H3v6h3.5l4.5 4V5Z" />
      <path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11" />
    </svg>
  );
}

type SmallIconProps = { className: string };

function ListIcon({ className }: SmallIconProps) {
  return (
    <SmallIcon className={className}>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </SmallIcon>
  );
}
