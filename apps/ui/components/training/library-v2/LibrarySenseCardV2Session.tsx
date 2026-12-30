"use client";
import { usePrimaryTranslationLanguage } from "@/components/practice/article/AdditionalCardTranslation";
import { dailyExerciseLimitReached } from "@/lib/training/dailyExerciseAllowance";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {beginLibraryRefresh, beginProviderAction, type FinishProviderAction} from "@/lib/diagnostics/client";
import { useLibraryCardRefresh } from "./useLibraryCardRefresh";
import { useCardLoadDiagnostics } from "@/lib/diagnostics/useCardLoadDiagnostics";
import {useCollectionComposition} from '@/components/library/sharing/useCollectionComposition';
import {CollectionAdditionRecovery, CollectionCompositionConfirmation} from '@/components/library/sharing/CollectionCompositionConfirmation';
import {useSelectedMembership} from '@/components/library/sharing/useSelectedMembership';
import { noteRevision, type OwnNote } from "@/lib/collections/sharing/noteContract";
import {clearPlatformNoteMaterial} from "@/lib/platform/noteMaterialPresentation";

import { useUserEventHints } from "@/lib/events/userEventHints";
import React from "react";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { organizationCopy } from "@/components/library/organization/copy";
import dialog from "./AuthorEntryArchiveDialog.module.css";
import { LibraryActiveTrainingEntry, LibraryAssistantMeaning } from "../wordlist/GlobalAssistantContext";
import { TrainingExclusionUndoNotice } from "../v2/TrainingExclusionUndoNotice";
import { getUiMessages } from "@/lib/uiMessages";
import { onDictionaryTranslationReady, onDictionaryTranslationRevalidate } from "@/lib/translation/dictionaryTranslationEvents";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import {
  fetchPlatformV2CrossReferenceTarget,
  fetchPlatformV2LibraryGroup,
  requestPlatformV2LibraryTranslation,
} from "@/lib/platform/platformV2LibraryClient";
import { resolvePlatformV2Audio } from "@/lib/platform/platformV2TrainingClient";
import { performPlatformV2LibraryAction } from "@/lib/platform/platformV2TrainingActionClient";
import { onPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import { localizedField } from "@/lib/i18n/catalog";
import {
  addWordsToUserList,
  createUserList,
  fetchEntryListMemberships,
  removeWordsFromUserList,
} from "@/lib/trainingService";
import type { EntryLearningListMembership, WordListSummary } from "@/lib/types";
import type { CardTypeId } from "../../../../../packages/shared/types/platform";
import type { PlatformHeadwordGroupV2 } from "../../../../../packages/shared/types/platformV2";
import { LibrarySenseCardGroup } from "./LibrarySenseCardGroup";
import { LibraryCollectionsPicker } from "./LibraryCollectionsPicker";
import { SenseCardReportSheet } from "@/components/feedback/SenseCardReportSheet";
import { freezeSenseCardDiagnosticSnapshot } from "@/lib/feedback/diagnosticReportClient";
import {
  buildLibrarySenseCardGroupModel,
  librarySenseCardIdentity,
  type LibraryMutationCapability,
} from "./librarySenseCardModel";

import { readCurrentTrainingCard, type CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import { IndependentEntryCopyDialog, type OpenIndependentCopy } from "./IndependentEntryCopyDialog";
import { AuthorEntryArchiveDialog } from "./AuthorEntryArchiveDialog";
import { trainingArticleProtection, type TrainingArticleGuard } from "./trainingArticleGuard";

type Props = {
  trainingGuard?: TrainingArticleGuard;
  currentCard?: CurrentTrainingCardContext;
  revealActiveMeaning?: boolean;
  entryId: string;
  initialGroup?: PlatformHeadwordGroupV2;
  initialReferenceTarget?: LibraryReferenceTarget;
  headword: string;
  cardTypeId?: CardTypeId;
  contentLanguageCode: string;
  translationTargetLanguageCode: string | null;
  interfaceLanguage: OnboardingLanguage;
  userId?: string;
  userLists?: WordListSummary[];
  currentCollection?: WordListSummary;
  dictionaryIdInSummary?: string | null;
  onEditPersonal?: (entryIds: string[]) => void;
  onArchived?: (entryId: string) => void;
  onOpenCopied?: (copy: OpenIndependentCopy) => void;
  onListsUpdated?: () => Promise<void> | void;
  onTrainWord?: (entryId: string) => void;
  onOpenListMembership?: (membership: EntryLearningListMembership) => void;
};

type DetailsContext = "library" | "training-more";
export type LibraryReferenceTarget = {
  query: string;
  sourceDictionaryId: string;
  targetHeadwordGroupId: string | null;
  targetEntryId: string | null;
};

function presentationEntryId(entry: PlatformHeadwordGroupV2["entries"][number]) {
  return entry.kind === "sense-card" ? entry.entryId : entry.crossReferenceId;
}

function keepSearchMatchEvidence(
  entries: PlatformHeadwordGroupV2["entries"],
  seed: PlatformHeadwordGroupV2,
): PlatformHeadwordGroupV2["entries"] {
  const evidence = new Map(seed.entries.flatMap(entry =>
    entry.matchEvidence ? [[presentationEntryId(entry), entry.matchEvidence] as const] : [],
  ));
  if (!evidence.size) return entries;
  return entries.map(entry => {
    const matchEvidence = evidence.get(presentationEntryId(entry));
    return matchEvidence && !entry.matchEvidence ? { ...entry, matchEvidence } : entry;
  });
}

// Browse responses omit scenes, even when they supply fresh translations.
// Carry only the scene for an unchanged, still-readable meaning until the
// exact lookup replaces the entire group (including any removed scene).
function withCurrentScenes(seed: PlatformHeadwordGroupV2, current: PlatformHeadwordGroupV2) {
  if (seed.headwordGroupId !== current.headwordGroupId ||
      seed.dictionary.dictionaryId !== current.dictionary.dictionaryId) return seed;
  const scenes = new Map(current.entries.flatMap(entry =>
    entry.kind === "sense-card" && !entry.referenceOnly && entry.illustration
      ? [[entry.entryId, entry] as const] : [],
  ));
  if (!scenes.size) return seed;
  return { ...seed, entries: seed.entries.map(entry => {
    if (entry.kind !== "sense-card" || entry.referenceOnly || entry.illustration) return entry;
    const source = scenes.get(entry.entryId);
    return source && source.contentRevision === entry.contentRevision && source.sourceVersion === entry.sourceVersion
      ? { ...entry, illustration: source.illustration } : entry;
  }) };
}

export function LibrarySenseCardV2Session(props: Props) {
  return <SenseCardV2Session {...props} cardTypeId="word-to-definition" context="library" />;
}

export function TrainingMoreSenseCardV2Session(props: Props) {
  return <SenseCardV2Session {...props} trainingGuard={props.trainingGuard ?? {entryId:props.entryId,headwordGroupId:props.initialGroup?.headwordGroupId ?? null}} context="training-more" />;
}

function SenseCardV2Session({
  trainingGuard,
  currentCard,
  revealActiveMeaning = true,
  context,
  entryId,
  initialGroup,
  initialReferenceTarget,
  headword,
  cardTypeId = "word-to-definition",
  contentLanguageCode,
  translationTargetLanguageCode,
  interfaceLanguage,
  userId,
  userLists = [],
  currentCollection,
  dictionaryIdInSummary,
  onEditPersonal,
  onArchived,
  onOpenCopied,
  onListsUpdated,
  onTrainWord,
  onOpenListMembership,
}: Props & { context: DetailsContext }) {
  const permittedCurrentCard = context === "training-more" ? currentCard : undefined;
  const translationLanguage = usePrimaryTranslationLanguage(
    initialGroup?.dictionary.sourceLanguageCode ?? contentLanguageCode, translationTargetLanguageCode,
  );
  const compatibleInitialGroup = React.useMemo(() => {
    const selectedEntry = initialGroup?.entries.find((entry) =>
      entry.kind === "sense-card"
        ? entry.entryId === entryId
        : entry.crossReferenceId === entryId,
    );
    if (!initialGroup || !selectedEntry) return null;
    if (selectedEntry.kind === "sense-card" && selectedEntry.card && selectedEntry.card.cardTypeId !== cardTypeId) return null;
    return clearPlatformNoteMaterial(initialGroup);
  }, [entryId, initialGroup, cardTypeId]);
  const [group, setGroup] = React.useState<PlatformHeadwordGroupV2 | null>(
    initialReferenceTarget ? null : compatibleInitialGroup,
  );
  const latestInitialGroup = React.useRef(compatibleInitialGroup);
  latestInitialGroup.current = compatibleInitialGroup;
  const trainingInitialGroup = context === "training-more" ? compatibleInitialGroup : null;
  const libraryInitialGroupKey = React.useMemo(
    () => context === "library" && compatibleInitialGroup ? JSON.stringify(initialGroup) : null,
    [context, compatibleInitialGroup, initialGroup],
  );
  const [referenceHistory, setReferenceHistory] = React.useState<Array<{ target: LibraryReferenceTarget | null; meaningId: string }>>([]);
  const [activeReferenceTarget, setActiveReferenceTarget] = React.useState<LibraryReferenceTarget | null>(initialReferenceTarget ?? null);
  const [busyIdentity, setBusyIdentity] = React.useState<string | null>(null);
  const copyReviewGeneration = React.useRef(0);
  const [copyReviewRequired,setCopyReviewRequired] = React.useState(false);
  const [copyEntryId,setCopyEntryId] = React.useState<string|null>(null);
  const [archiveEntryId, setArchiveEntryId] = React.useState<string | null>(null);
  const [audioBusy, setAudioBusy] = React.useState(false);
  const audioController=React.useRef<AbortController|null>(null);
  const [translationStates, setTranslationStates] = React.useState<
    Record<string, "pending" | "failed">
  >({});
  const [error, setError] = React.useState<string | null>(null);
  const [savedReview, setSavedReview] = React.useState<{ identity: string; messageKey: string; revision: string } | null>(null);
  const [lookupError, setLookupError] = React.useState<
    "forbidden" | "timeout" | "contract" | "unavailable" | null
  >(null);
  const [acceptedRefreshFailed, setAcceptedRefreshFailed] = React.useState(false);
  const unverifiedActionIdentity = React.useRef<string | null>(null);
  const [lookupRetry, setLookupRetry] = React.useState(0);
  const [loading, setLoading] = React.useState(!compatibleInitialGroup || Boolean(initialReferenceTarget));
  const [membershipsByEntryId, setMembershipsByEntryId] = React.useState<
    Record<string, EntryLearningListMembership[]>
  >({});
  const [recentState, setRecentState] = React.useState<{userId:string; ids:string[]} | null>(null);
  const recentCollectionIds = recentState && recentState.userId === userId ? recentState.ids : [];
  React.useEffect(() => {
    if (!userId) { setRecentState(null); return; }
    try { const value = JSON.parse(localStorage.getItem(`2000nl:recent-collections:${userId}`) ?? "[]"); setRecentState({userId, ids:Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, 3) : []}); }
    catch { setRecentState({userId, ids:[]}); }
  }, [userId]);
  const rememberCollection = (id: string) => {
    if (!userId) return;
    setRecentState(previous => { const next = [id, ...(previous?.userId === userId ? previous.ids : []).filter(item => item !== id)].slice(0, 3); try { localStorage.setItem(`2000nl:recent-collections:${userId}`, JSON.stringify(next)); } catch {} return {userId, ids:next}; });
  };
  const [membershipState, setMembershipState] = React.useState<"loading" | "ready" | "failed">("loading");
  const [collectionsEntryId, setCollectionsEntryId] = React.useState<
    string | null
  >(null);
  const [collectionBusyListId, setCollectionBusyListId] = React.useState<
    string | null
  >(null);
  const [reportSnapshot, setReportSnapshot] = React.useState<ReturnType<typeof freezeSenseCardDiagnosticSnapshot> | null>(null);
  const [collectionStatus, setCollectionStatus] = React.useState<string | null>(
    null,
  );
  const [activeMeaningId, setActiveMeaningId] = React.useState<string>(initialReferenceTarget?.targetEntryId ?? entryId);
  const visibleMeaningRef=React.useRef({activeMeaningId,revealActiveMeaning,translationLanguage});
  visibleMeaningRef.current={activeMeaningId,revealActiveMeaning,translationLanguage};
  const translationPollTimers = React.useRef<Record<string, number>>({});
  const translationRequests = React.useRef(new Map<string, AbortController>());
  const translationSession = React.useRef(0);
  const groupRequestSequence = React.useRef(0);
  const foregroundRead = React.useRef<number | null>(null);
  const noteInvalidation = React.useRef(0);
  const actionGeneration = React.useRef(0);
  const pendingActions = React.useRef(new Set<string>());
  const membershipGeneration = React.useRef(0);
  const pendingCollectionWrites = React.useRef(0);
  const articleScope = JSON.stringify([
    entryId,
    currentCollection?.id ?? null,
    currentCollection?.type ?? null,
    userId ?? null,
    cardTypeId,
    contentLanguageCode,
    permittedCurrentCard?.sessionId ?? null,
    permittedCurrentCard?.permitId ?? null,
    activeReferenceTarget?.query ?? null,
    activeReferenceTarget?.sourceDictionaryId ?? null,
    activeReferenceTarget?.targetHeadwordGroupId ?? null,
    activeReferenceTarget?.targetEntryId ?? null,
  ]);
  const detailIdentity = JSON.stringify([articleScope, translationLanguage]);
  const previousLibraryScope = React.useRef<string | null>(null);
  const exactUntranslatedArticle = React.useRef<{
    scope: string;
    seedKey: string | null;
    group: PlatformHeadwordGroupV2;
  } | null>(null);
  useCardLoadDiagnostics(detailIdentity, loading ? "loading" : lookupError || !group ? "failed" : "ready");
  const detailIdentityRef = React.useRef(detailIdentity);
  const [ownNoteReceipts, setOwnNoteReceipts] = React.useState<{ scope: string; notes: Map<string, OwnNote> }>();
  const [noteAuthority,setNoteAuthority]=React.useState<{scope:string;group:PlatformHeadwordGroupV2;ownOnly?:boolean}|null>(null);
  React.useEffect(()=>()=>audioController.current?.abort(),[detailIdentity]);

  React.useEffect(() => {
    detailIdentityRef.current = detailIdentity;
    setOwnNoteReceipts(current => current?.scope === detailIdentity ? current : undefined);
    actionGeneration.current += 1;
    membershipGeneration.current += 1;
    setBusyIdentity(null);
    setAudioBusy(false);
    setAcceptedRefreshFailed(false);
    unverifiedActionIdentity.current = null;
    setError(null);
    setSavedReview(null);
    setMembershipsByEntryId({});
    setMembershipState("loading");
    setCollectionsEntryId(null);
    setCollectionBusyListId(null);
    setCollectionStatus(null);
    setReportSnapshot(null);
    setArchiveEntryId(null);
  }, [detailIdentity]);

  React.useEffect(() => {
    translationSession.current += 1;
    for (const controller of translationRequests.current.values()) controller.abort();
    translationRequests.current.clear();
    for (const timer of Object.values(translationPollTimers.current)) {
      window.clearTimeout(timer);
    }
    translationPollTimers.current = {};
    setTranslationStates({});
  }, [detailIdentity]);

  React.useEffect(() => {
    setReferenceHistory([]);
    setActiveReferenceTarget(initialReferenceTarget ?? null);
  }, [entryId, initialReferenceTarget]);

  const load = React.useCallback(
    async (
      signal?: AbortSignal,
      expectedTranslationSession?: number,
      expectedDetailIdentity?: string,
      background = false,
    ) => {
      if (
        expectedDetailIdentity &&
        expectedDetailIdentity !== detailIdentityRef.current
      ) {
        return null;
      }
      const copyReviewAtStart = copyReviewGeneration.current;
      const requestSequence = ++groupRequestSequence.current;
      const noteVersion = noteInvalidation.current;
      if (!background) {
        foregroundRead.current = requestSequence;
        setLoading(true);
      }
      try {
      const readArticle = async () => {
        // Normal Library authorization owns the whole article, including siblings.
        // The displayed-card exception is only a fallback for an unavailable entry;
        // its exact-entry response must never inherit siblings from the display seed.
        try {
          const article = await fetchPlatformV2LibraryGroup({
            entryId, cardTypeId, contentLanguageCode,
            translationTargetLanguageCode: translationLanguage, signal,
            ...(userId?{expectedUserId:userId}:{}),
          });
          if (article || !permittedCurrentCard || !userId) return article;
        } catch (cause) {
          if (!permittedCurrentCard || !userId || signal?.aborted) throw cause;
        }
        if (signal?.aborted || requestSequence !== groupRequestSequence.current) return null;
        // A failed ordinary read cannot keep authorizing the full seeded article.
        setGroup(null);
        return (await readCurrentTrainingCard(userId!, {
          ...permittedCurrentCard!, entryId, cardTypeId, contentLanguageCode,
          translationTargetLanguageCode: translationLanguage,
        }, signal)).groups[0] ?? null;
      };
      const next = activeReferenceTarget
        ? await fetchPlatformV2CrossReferenceTarget({
            query: activeReferenceTarget.query,
            sourceDictionaryId: activeReferenceTarget.sourceDictionaryId,
            targetHeadwordGroupId: activeReferenceTarget.targetHeadwordGroupId,
            targetEntryId: activeReferenceTarget.targetEntryId,
            cardTypeId,
            contentLanguageCode,
            translationTargetLanguageCode: translationLanguage,
            signal,
            ...(userId?{expectedUserId:userId}:{}),
          })
        : await readArticle();
      if (
        signal?.aborted ||
        requestSequence !== groupRequestSequence.current ||
        (expectedTranslationSession != null &&
          expectedTranslationSession !== translationSession.current) ||
        (expectedDetailIdentity &&
          expectedDetailIdentity !== detailIdentityRef.current)
      ) {
        return null;
      }
      exactUntranslatedArticle.current = context === "library" && !translationLanguage && next
        ? { scope: articleScope, seedKey: libraryInitialGroupKey, group: next }
        : null;
      setGroup(next);
      setNoteAuthority(next && noteVersion === noteInvalidation.current ? {scope:detailIdentity,group:next} : null);
      if (next && copyReviewGeneration.current === copyReviewAtStart) setCopyReviewRequired(false);
      setLookupError(next ? null : "unavailable");
      return next;
      } catch (error) {
        if (!signal?.aborted && requestSequence === groupRequestSequence.current &&
            (expectedTranslationSession == null || expectedTranslationSession === translationSession.current) &&
            (!expectedDetailIdentity || expectedDetailIdentity === detailIdentityRef.current)) {
          if (!(error && typeof error === "object" && "name" in error && error.name === "AbortError")) { setGroup(null); setNoteAuthority(null); setLookupError("unavailable"); }
        }
        throw error;
      } finally {
        if (foregroundRead.current === requestSequence) {
          foregroundRead.current = null;
          if (!signal?.aborted) setLoading(false);
        }
      }
    },
    [
      activeReferenceTarget,
      articleScope,
      context,
      detailIdentity,
      libraryInitialGroupKey,
      permittedCurrentCard,
      userId,
      cardTypeId,
      contentLanguageCode,
      entryId,
      translationLanguage,
    ],
  );

  React.useEffect(() => {
    const controller = new AbortController();
    // An equivalent Library list result must not replace the exact article
    // with its preview. A changed or missing result still needs revalidation.
    const previous = exactUntranslatedArticle.current;
    exactUntranslatedArticle.current = null;
    // The exact null-language lookup has no translations to carry forward.
    const retainArticle = translationLanguage && previous?.scope === articleScope &&
      previous.seedKey === libraryInitialGroupKey;
    const displaySeed = activeReferenceTarget ? null : trainingInitialGroup ?? latestInitialGroup.current;
    const sameLibraryScope = previousLibraryScope.current === articleScope;
    previousLibraryScope.current = context === "library" ? articleScope : null;
    setGroup(current => {
      if (retainArticle && current === previous.group) return current;
      return translationLanguage && sameLibraryScope && current && displaySeed
        ? withCurrentScenes(displaySeed, current) : displaySeed;
    });
    setError(null);
    setLookupError(null);
    // initialGroup is a display seed, not evidence of the current server policy.
    void load(controller.signal)
      .catch((cause) => {
        const aborted =
          controller.signal.aborted ||
          Boolean(
            cause &&
              typeof cause === "object" &&
              "name" in cause &&
              cause.name === "AbortError",
          );
        if (!aborted) {
          const message = cause instanceof Error ? cause.message : "";
          setLookupError(
            message === "platform_request_timeout"
              ? "timeout"
              : message === "contract-mismatch"
                ? "contract"
                : message === "lookup_http_401" || message === "lookup_http_403"
                  ? "forbidden"
                  : "unavailable",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [activeReferenceTarget, articleScope, context, libraryInitialGroupKey, trainingInitialGroup, translationLanguage, load, lookupRetry]);

  const model = React.useMemo(() => {
    const matchesSelectedEntry = group?.entries.some((candidate) =>
      candidate.kind === "sense-card"
        ? candidate.entryId === entryId
        : candidate.crossReferenceId === entryId,
    );
    const compatibleGroup =
      group && (activeReferenceTarget || matchesSelectedEntry) ? group : null;
    if (!compatibleGroup) return null;
    const authorized = userId && noteAuthority?.scope === detailIdentity && noteAuthority.group === compatibleGroup;
    const readableGroup = authorized && !noteAuthority.ownOnly
      ? compatibleGroup
      : clearPlatformNoteMaterial(compatibleGroup, authorized ? userId : undefined);
    const recent = ownNoteReceipts?.scope === detailIdentity ? ownNoteReceipts.notes : undefined;
    const entriesWithNotes = recent && userId ? readableGroup.entries.map(entry => {
      if (entry.kind !== "sense-card") return entry;
      const receipt = recent.get(entry.entryId);
      if (!receipt) return entry;
      const material = entry.noteMaterial ?? [];
      const own = material.find(note => note.isOwn && note.ownerUserId === userId);
      if (own && noteRevision(own.revision) && BigInt(own.revision) >= BigInt(receipt.revision)) return entry;
      const otherNotes = material.filter(note => !note.isOwn || note.ownerUserId !== userId);
      return { ...entry, noteMaterial: receipt.notes ? [...otherNotes, {
        noteId: own?.noteId ?? receipt.entryId, ownerUserId: userId, text: receipt.notes, revision: receipt.revision, isOwn: true,
      }] : otherNotes };
    }) : readableGroup.entries;
    // A direct article refresh omits the search query. Keep only match cues
    // from the same authorized article; the refreshed entries still own all content and actions.
    const sameDictionaryGroup = compatibleInitialGroup?.headwordGroupId === readableGroup.headwordGroupId &&
      compatibleInitialGroup.dictionary.dictionaryId === readableGroup.dictionary.dictionaryId;
    const entries = !activeReferenceTarget && sameDictionaryGroup
      ? keepSearchMatchEvidence(entriesWithNotes, compatibleInitialGroup)
      : entriesWithNotes;
    return buildLibrarySenseCardGroupModel({ ...readableGroup, entries }, interfaceLanguage, cardTypeId);
  }, [activeReferenceTarget, cardTypeId, compatibleInitialGroup, entryId, group, interfaceLanguage,userId,detailIdentity,noteAuthority,ownNoteReceipts]);

  React.useEffect(() => {
    setActiveMeaningId(initialReferenceTarget?.targetEntryId ?? entryId);
  }, [entryId, initialReferenceTarget]);

  React.useEffect(() => {
    if (!group) return;
    const matchingActiveEntry = group.entries.find((candidate) =>
      candidate.kind === "sense-card"
        ? candidate.entryId === activeMeaningId
        : candidate.crossReferenceId === activeMeaningId,
    );
    if (matchingActiveEntry) return;

    const targetEntryId = activeReferenceTarget?.targetEntryId;
    if (targetEntryId) {
      const matchingTargetEntry = group.entries.find(candidate => presentationEntryId(candidate) === targetEntryId);
      if (matchingTargetEntry) {
        setActiveMeaningId(targetEntryId);
      }
      return;
    }

    if (activeReferenceTarget) {
      const firstMeaning = group.entries.find(
        (candidate) => candidate.kind === "sense-card",
      );
      if (firstMeaning) setActiveMeaningId(firstMeaning.entryId);
      return;
    }

    const firstMeaning = group.entries.find(
      (candidate) => candidate.kind === "sense-card",
    );
    if (firstMeaning) {
      setActiveMeaningId(firstMeaning.entryId);
    }
  }, [activeMeaningId, activeReferenceTarget, group]);

  const loadMemberships = React.useCallback(
    async (
      entryIds: string[],
      expectedDetailIdentity: string,
      preserveReady = false,
    ) => {
      if (expectedDetailIdentity !== detailIdentityRef.current) return false;
      const expectedMembershipGeneration = ++membershipGeneration.current;
      const isCurrent = () =>
        expectedDetailIdentity === detailIdentityRef.current &&
        expectedMembershipGeneration === membershipGeneration.current;
      if (!userId || !entryIds.length) {
        if (isCurrent()) { setMembershipsByEntryId({}); setMembershipState("ready"); }
        return isCurrent();
      }
      setMembershipState(previous => preserveReady && previous === "ready" ? "ready" : "loading");
      try {
        const memberships = await fetchEntryListMemberships(entryIds);
        if (!isCurrent()) return false;
        setMembershipsByEntryId(
          Object.fromEntries(
            entryIds.map((meaningEntryId) => [
              meaningEntryId,
              memberships.get(meaningEntryId) ?? [],
            ]),
          ),
        );
        setMembershipState("ready");
        return true;
      } catch {
        // A failed read is unknown, not an empty membership set.
        if (isCurrent()) setMembershipState("failed");
        return false;
      }
    },
    [userId],
  );

  const selectedMembership=useSelectedMembership(userId??'',currentCollection?.type==='user'?currentCollection.id:null,model?.meanings.map(meaning=>meaning.entryId)??[],detailIdentity,context==='library'&&Boolean(userId)&&process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true');
  const refreshSelectedMembership=selectedMembership.refresh;
  const membershipEntryIdsKey=JSON.stringify(model?.meanings.map(meaning=>meaning.entryId)??[]);
  React.useEffect(() => {
    const ids=JSON.parse(membershipEntryIdsKey) as string[];
    if (!ids.length) {
      membershipGeneration.current += 1;
      setMembershipsByEntryId({});
      return;
    }
    void loadMemberships(ids,detailIdentity);
  }, [detailIdentity, loadMemberships, membershipEntryIdsKey]);

  const refreshCard = useLibraryCardRefresh(detailIdentity, async (hint, signal) => {
    if (foregroundRead.current !== null) return null;
    const expected = translationSession.current;
    const sequence = groupRequestSequence.current + 1;
    const failed = beginLibraryRefresh();
    const isCurrent = () => !signal.aborted && detailIdentity === detailIdentityRef.current &&
      sequence === groupRequestSequence.current;
    if (hint.memberships) {
      if (!hint.changed) setNoteAuthority(current => current && {...current, ownOnly:true});
      if (model) void loadMemberships(model.meanings.map(meaning => meaning.entryId), detailIdentity, true);
    }
    const groupRead = load(signal, expected, detailIdentity, true);
    let next;
    try {
      next = await groupRead;
    } catch {
      if (!isCurrent()) return null;
      failed();
      return false;
    }
    if (!isCurrent()) return null;
    if (!next) {
      failed();
      return false;
    }
    const visible = visibleMeaningRef.current;
    if (hint.translation && expected === translationSession.current && visible.revealActiveMeaning &&
        visible.activeMeaningId === activeMeaningId && visible.translationLanguage === translationLanguage) {
      const entry = next.entries.find(item => item.kind === "sense-card" && item.entryId === activeMeaningId);
      if (entry?.kind === "sense-card" && entry.capabilities.some(cap =>
        cap.actionId === "request-translation" && cap.targetLanguageCode === translationLanguage)) {
        void handleRequestTranslation(entry.entryId, entry.card?.cardTypeId ?? cardTypeId, false, expected);
      }
    }
    return true;
  });

  const showOwnNoteReceipt = React.useCallback((receipt: OwnNote) => {
    if (detailIdentity !== detailIdentityRef.current) return;
    setOwnNoteReceipts(current => {
      const notes = new Map(current?.scope === detailIdentity ? current.notes : undefined);
      const previous = notes.get(receipt.entryId);
      if (previous && BigInt(previous.revision) >= BigInt(receipt.revision)) return current;
      notes.set(receipt.entryId, receipt);
      return { scope: detailIdentity, notes };
    });
    void refreshCard({ changed: true });
  }, [detailIdentity, refreshCard]);

  const canCopyMeaning = context === "library" && !model?.isOwnPersonal &&
    process.env.NEXT_PUBLIC_INDEPENDENT_ENTRY_COPY_ENABLED === "true" &&
    Boolean(onOpenCopied && userId) && !loading && !lookupError && !copyReviewRequired;
  const editPersonalRef = React.useRef(onEditPersonal);
  editPersonalRef.current = onEditPersonal;
  const publishMeaning = React.useContext(LibraryAssistantMeaning);
  const selectedMeaning = model?.meanings.find(meaning => meaning.entryId === activeMeaningId);
  const activeTrainingEntryId = React.useContext(LibraryActiveTrainingEntry) ?? trainingGuard?.entryId;
  const selectedCard = group?.entries.find(entry => entry.kind === "sense-card" && entry.entryId === activeMeaningId);
  const selectedCardTypeId = selectedCard?.kind === "sense-card" ? selectedCard.card?.cardTypeId : null;
  const markKnown = selectedMeaning?.markKnown;
  const progress = selectedMeaning?.meaningProgress;
  const alreadyKnown = progress?.exclusionId || progress?.directions.some(direction =>
    direction.cardTypeId === selectedCardTypeId && direction.knownMarkId);
  const exclusionKey = context === "library" && userId && !loading && !lookupError && !acceptedRefreshFailed &&
    !busyIdentity && !alreadyKnown && markKnown && markKnown.target.entryId === activeMeaningId && activeTrainingEntryId !== activeMeaningId &&
    markKnown.target.cardTypeId === selectedCardTypeId && (selectedCardTypeId === "word-to-definition" || selectedCardTypeId === "definition-to-word")
    ? JSON.stringify([detailIdentity, markKnown.target]) : null;
  const [exclusionConfirmation, setExclusionConfirmation] = React.useState<string | null>(null);
  if (exclusionConfirmation && exclusionConfirmation !== exclusionKey) setExclusionConfirmation(null);
  const verifiedSelection = React.useRef<string | null>(null);
  const selectionKey = JSON.stringify([detailIdentity, activeMeaningId]);
  React.useLayoutEffect(() => () => {
    verifiedSelection.current = null;
    publishMeaning?.(null);
  }, [publishMeaning]);
  React.useLayoutEffect(() => {
    if (!publishMeaning || context !== "library") return;
    if (lookupError || (!loading && !selectedMeaning)) {
      verifiedSelection.current = null;
      publishMeaning({ articleId: entryId, userId, meaning: null });
      return;
    }
    if (loading || !model || !selectedMeaning) {
      // A same-sense refresh can briefly replace an authorized group with its initial seed.
      if (verifiedSelection.current !== selectionKey) publishMeaning(null);
      return;
    }
    verifiedSelection.current = selectionKey;
    publishMeaning({
      articleId: entryId,
      userId,
      meaning: {
        entryId: selectedMeaning.entryId,
        word: model.headword,
        languageCode: group?.dictionary.sourceLanguageCode ?? contentLanguageCode,
        definition: selectedMeaning.definition?.text ?? "",
        translation: [selectedMeaning.entryTranslation, ...selectedMeaning.entryTranslationAlternatives, selectedMeaning.definition?.translation]
          .filter(Boolean).join(" · ") || null,
        ordinal: selectedMeaning.displayOrdinal,
        cardTypeId: selectedCardTypeId ?? null,
        presentationIdentity: markKnown?.target.stateRevision,
        onOpenExclusion: exclusionKey ? () => setExclusionConfirmation(exclusionKey) : undefined,
        editable: Boolean(model.isOwnPersonal),
        examples: group?.entries.flatMap(entry => entry.kind === "sense-card" && entry.entryId === selectedMeaning.entryId
          ? entry.contentNodes.filter(node => node.kind === "example").map(node => node.text) : []),
        onEditPersonal: model.isOwnPersonal && selectedMeaning.canEditPersonal && editPersonalRef.current
          ? () => editPersonalRef.current?.([selectedMeaning.entryId]) : undefined,
        onCopyToDictionary: canCopyMeaning ? () => setCopyEntryId(selectedMeaning.entryId) : undefined,
        onNoteSaved: showOwnNoteReceipt,
      },
    });
  }, [publishMeaning, context, model, selectedMeaning, lookupError, loading, entryId, userId, group, contentLanguageCode, showOwnNoteReceipt, selectionKey, canCopyMeaning, selectedCardTypeId, exclusionKey, markKnown]);

  const pendingBulkRefresh = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (context !== "library" || !userId) return;
    const unsubscribe = onPlatformV2CardStateChanged((changedEntryId, actualChange) => {
      // A bulk update may affect any of the meanings currently open.
      if (changedEntryId !== undefined || !actualChange) return;
      if (foregroundRead.current !== null) {
        pendingBulkRefresh.current = detailIdentity;
      } else {
        void refreshCard({ changed: true });
      }
    });
    return () => { unsubscribe(); };
  }, [context, detailIdentity, refreshCard, userId]);
  React.useEffect(() => {
    if (loading || pendingBulkRefresh.current !== detailIdentity) return;
    pendingBulkRefresh.current = null;
    void refreshCard({ changed: true });
  }, [detailIdentity, loading, refreshCard]);

  const flushCollectionHints = useUserEventHints(userId, ["collections.changed","notes.changed"], (actualChange = true) => {
    // Revoke old shared note authority before an invalidation can wait behind a read.
    // An idle reconcile can keep the reader's own note mounted.
    if (actualChange) {
      noteInvalidation.current += 1;
      setNoteAuthority(null);
      setOwnNoteReceipts(undefined);
    }
    return refreshCard({ memberships: true, changed: actualChange });
  }, () => pendingCollectionWrites.current > 0 || pendingActions.current.has(detailIdentityRef.current));

  const handleAction = async (capability: LibraryMutationCapability) => {
    const expectedDetailIdentity = detailIdentityRef.current;
    const pendingKey = expectedDetailIdentity;
    if (unverifiedActionIdentity.current === expectedDetailIdentity) return;
    if (trainingGuard?.entryId === capability.target.entryId) return;
    if (pendingActions.current.has(pendingKey)) return;
    pendingActions.current.add(pendingKey);
    const expectedActionGeneration = ++actionGeneration.current;
    const isCurrentAction = () =>
      expectedDetailIdentity === detailIdentityRef.current &&
      expectedActionGeneration === actionGeneration.current;
    setBusyIdentity(
      librarySenseCardIdentity(
        capability.target.entryId,
        capability.target.cardTypeId,
      ),
    );
    setError(null);
    try {
      const result = await performPlatformV2LibraryAction(capability, { userId });
      if (!isCurrentAction()) return;
      unverifiedActionIdentity.current = expectedDetailIdentity;
      const fresh = await load(undefined, undefined, expectedDetailIdentity);
      if (!fresh) throw new Error("accepted_action_refresh_failed");
      if (isCurrentAction()) {
        unverifiedActionIdentity.current = null;
        if (capability.actionId === "review-card") {
          setSavedReview({
            identity: librarySenseCardIdentity(capability.target.entryId, capability.target.cardTypeId),
            messageKey: capability.messageKey,
            revision: result.card.stateRevision,
          });
        }
      }
    } catch (cause) {
      if (isCurrentAction()) {
        if (unverifiedActionIdentity.current === expectedDetailIdentity) {
          setAcceptedRefreshFailed(true);
          setLoading(false);
        } else if (cause instanceof Error && cause.message === dailyExerciseLimitReached) {
          setError(localizedField("trainingSetup", "dailyExerciseLimit")[interfaceLanguage]);
        } else if(cause instanceof Error && ["state_conflict","card_is_known","platform_action_not_available"].includes(cause.message)){
          await load(undefined,undefined,expectedDetailIdentity);
          if(isCurrentAction())setError(platformV2Message(interfaceLanguage,"senseCard.training.stateRefreshed"));
        }else setError(getUiMessages(interfaceLanguage).trainingSession.exclusion.failed);
      }
    } finally {
      pendingActions.current.delete(pendingKey);
      flushCollectionHints();
      if (isCurrentAction()) setBusyIdentity(null);
    }
  };

  const retryAcceptedRefresh = async () => {
    const expected = detailIdentityRef.current;
    try {
      const fresh = await load(undefined, undefined, expected);
      if (fresh && expected === detailIdentityRef.current) {
        unverifiedActionIdentity.current = null;
        setAcceptedRefreshFailed(false);
        setLookupError(null);
      }
    } catch {
      // The mutation was accepted. Retry only its read, never the action.
    } finally {
      if (expected === detailIdentityRef.current) setLoading(false);
    }
  };

  const handlePlayAudio = async () => {
    if (!group?.header.audio || !userId || audioController.current) return;
    const selected=group.entries.find(entry=>entry.kind==="sense-card"&&entry.entryId===entryId)
      ??group.entries.find(entry=>entry.kind==="sense-card");
    if(!selected||selected.kind!=="sense-card")return;
    const controller=new AbortController();audioController.current=controller;
    const expected=detailIdentityRef.current;
    const isCurrent=()=>!controller.signal.aborted&&expected===detailIdentityRef.current;
    const finish = beginProviderAction("audio_playback");
    setAudioBusy(true);setError(null);
    try {
      const url = await resolvePlatformV2Audio({
        cacheOwnerId: userId,entryId:selected.entryId,sourceVersion:selected.sourceVersion,
        currentCard:selected.entryId===entryId?permittedCurrentCard:undefined,
        signal:controller.signal,capability: group.header.audio,text: group.header.text,
      });
      if(!isCurrent()){ finish?.("cancelled"); return; }
      const audio = new Audio(url);await audio.play();
      finish?.(isCurrent() ? "ready" : "cancelled");
    } catch (cause) {
      finish?.(!isCurrent() ? "cancelled" : cause instanceof Error && cause.message === "audio_pending" ? "pending" : "failed");
      if(isCurrent())setError(platformV2Message(interfaceLanguage,"senseCard.audio.failed"));
    } finally {
      if(audioController.current===controller){audioController.current=null;if(expected===detailIdentityRef.current)setAudioBusy(false);}
    }
  };

  const collectionsMeaning = model?.meanings.find(
    (meaning) => meaning.entryId === collectionsEntryId,
  );

  const refreshMemberships = React.useCallback(async () => {
    if (!model) return;
    const results=await Promise.all([
      loadMemberships(model.meanings.map(meaning=>meaning.entryId),detailIdentity),
      refreshSelectedMembership(),
    ]);
    return results.every(Boolean);
  }, [detailIdentity, loadMemberships, model, refreshSelectedMembership]);

  const [compositionTarget,setCompositionTarget]=React.useState<{list:WordListSummary;entryId:string;included:boolean;userId:string;identity:string;visibleMeaning:string}|null>(null);
  const activeCompositionTarget=compositionTarget && compositionTarget.userId===userId && compositionTarget.identity===detailIdentity && compositionTarget.visibleMeaning===activeMeaningId ? compositionTarget : null;
  const startedComposition=React.useRef<typeof compositionTarget>(null);
  const composition=useCollectionComposition(userId ?? '',activeCompositionTarget?.list.id ?? '',()=>{
    const target=activeCompositionTarget;
    if(!target || target.userId!==userId || target.identity!==detailIdentityRef.current)return;
    if(!target.included)rememberCollection(target.list.id);
    void refreshMemberships().then(ready=>{if(target.identity!==detailIdentityRef.current)return;if(ready)setCollectionStatus(platformV2Message(interfaceLanguage,"senseCard.collections.saved"));});
    void Promise.resolve(onListsUpdated?.()).catch(()=>undefined);
    setCompositionTarget(null);
  });
  const saveComposition=composition.save, compositionCollectionId=composition.state.collectionId;
  React.useEffect(()=>{
    const target=activeCompositionTarget;
    if(!target || target.list.id!==compositionCollectionId || startedComposition.current===target)return;
    startedComposition.current=target;
    void saveComposition(target.included?{action:'remove',entryIds:[target.entryId]}:{action:'add',entryId:target.entryId});
  },[activeCompositionTarget,compositionCollectionId,saveComposition]);
  React.useEffect(()=>{
    if(composition.state.status==='failed')setCollectionStatus(platformV2Message(interfaceLanguage,"senseCard.collections.failed"));
  },[composition.state.status,interfaceLanguage]);

  const compositionBusy=Boolean(activeCompositionTarget && !["idle","failed"].includes(composition.state.status));

  const handleToggleList = async (list: WordListSummary, included: boolean, targetEntryId = collectionsEntryId) => {
    if (!targetEntryId || pendingCollectionWrites.current > 0 || compositionBusy) return;
    if(process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED==='true' && userId){
      setCollectionStatus(null);setCompositionTarget({list,entryId:targetEntryId,included,userId,identity:detailIdentity,visibleMeaning:activeMeaningId});return;
    }
    const isCurrent = () => detailIdentity === detailIdentityRef.current;
    pendingCollectionWrites.current++;
    setCollectionBusyListId(list.id);
    setCollectionStatus(null);
    try {
      const result = included
        ? await removeWordsFromUserList(list.id, [targetEntryId])
        : await addWordsToUserList(list.id, [targetEntryId]);
      if (result.error) throw result.error;
      if (!included && isCurrent()) rememberCollection(list.id);
      const membershipsReady = await refreshMemberships();
      if (!isCurrent()) return;
      // List counts elsewhere may refresh after the saved membership is shown.
      void Promise.resolve(onListsUpdated?.()).catch(() => undefined);
      if (!membershipsReady) return;
      setCollectionStatus(
        platformV2Message(interfaceLanguage, "senseCard.collections.saved"),
      );
    } catch {
      // The server may have committed before a connection failed. Reconcile by
      // reading only; never replay a membership mutation automatically.
      if (isCurrent()) await refreshMemberships();
      if (isCurrent()) {
        setCollectionStatus(
          platformV2Message(interfaceLanguage, "senseCard.collections.failed"),
        );
      }
    } finally {
      pendingCollectionWrites.current--;
      if (isCurrent()) setCollectionBusyListId(null);
      flushCollectionHints();
    }
  };

  const handleCreateList = async (name: string) => {
    if (!userId || !collectionsEntryId || compositionBusy) return;
    const isCurrent = () => detailIdentity === detailIdentityRef.current;
    pendingCollectionWrites.current++;
    setCollectionBusyListId("__new__");
    setCollectionStatus(null);
    try {
      const created = await createUserList({
        userId,
        name,
        language_code: contentLanguageCode,
      });
      if (!created?.id) throw new Error("create_list_failed");
      if(process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED==='true'){
        if(isCurrent())setCompositionTarget({list:created,entryId:collectionsEntryId,included:false,userId,identity:detailIdentity,visibleMeaning:activeMeaningId});
        return;
      }
      const result = await addWordsToUserList(created.id, [collectionsEntryId]);
      if (result.error) throw result.error;
      if (isCurrent()) rememberCollection(created.id);
      const membershipsReady = await refreshMemberships();
      if (!isCurrent()) return;
      await onListsUpdated?.();
      if (!isCurrent() || !membershipsReady) return;
      setCollectionStatus(
        platformV2Message(interfaceLanguage, "senseCard.collections.saved"),
      );
    } catch {
      if (isCurrent()) {
        setCollectionStatus(
          platformV2Message(interfaceLanguage, "senseCard.collections.failed"),
        );
      }
    } finally {
      pendingCollectionWrites.current--;
      if (isCurrent()) setCollectionBusyListId(null);
      flushCollectionHints();
    }
  };

  const handleRequestTranslation = React.useCallback(
    async (
      meaningEntryId: string,
      meaningCardTypeId: CardTypeId,
      force = false,
      expectedTranslationSession = translationSession.current,
      observation?: "manual" | FinishProviderAction,
    ) => {
      if (!translationLanguage) return;
      if (translationRequests.current.has(meaningEntryId)) return;
      const finish = observation === "manual" ? beginProviderAction("dictionary_translation") : observation;
      const controller = new AbortController();
      const identity = librarySenseCardIdentity(
        meaningEntryId,
        meaningCardTypeId,
      );
      if (translationPollTimers.current[identity]) {
        window.clearTimeout(translationPollTimers.current[identity]);
        delete translationPollTimers.current[identity];
      }
      setTranslationStates((current) => ({
        ...current,
        [identity]: "pending",
      }));
      translationRequests.current.set(meaningEntryId, controller);
      try {
        const status = await requestPlatformV2LibraryTranslation({
          entryId: meaningEntryId,
          ...(meaningEntryId === entryId && permittedCurrentCard ? { currentCard: permittedCurrentCard } : {}),
          targetLanguageCode: translationLanguage,
          force,
          signal: controller.signal,
        });
        if (controller.signal.aborted || expectedTranslationSession !== translationSession.current) { finish?.("cancelled"); return; }
        if (status === "ready") {
          finish?.("ready");
          if (observation) await load(undefined, expectedTranslationSession);
          else await refreshCard({ changed: true });
          if (expectedTranslationSession !== translationSession.current) return;
          setTranslationStates((current) => {
            const next = { ...current };
            delete next[identity];
            return next;
          });
        } else if (status === "pending") {
          translationPollTimers.current[identity] = window.setTimeout(
            () =>
              void handleRequestTranslation(
                meaningEntryId,
                meaningCardTypeId,
                false,
                expectedTranslationSession,
                finish,
              ),
            3000,
          );
        } else {
          finish?.("failed");
          setTranslationStates((current) => ({
            ...current,
            [identity]: "failed",
          }));
        }
      } catch {
        if (controller.signal.aborted || expectedTranslationSession !== translationSession.current) { finish?.("cancelled"); return; }
        finish?.("failed");
        setTranslationStates((current) => ({
          ...current,
          [identity]: "failed",
        }));
      } finally {
        if (translationRequests.current.get(meaningEntryId) === controller) translationRequests.current.delete(meaningEntryId);
      }
    },
    [load, refreshCard, translationLanguage, entryId, permittedCurrentCard],
  );

  const automaticallyPrepared = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!revealActiveMeaning || loading || !group || !translationLanguage) return;
    const entry = group.entries.find(item => item.kind === "sense-card" && item.entryId === activeMeaningId);
    if (!entry || entry.kind !== "sense-card") return;
    const capability = entry.capabilities.find(item => item.actionId === "request-translation");
    if (!capability) return;
    const key = `${detailIdentity}:${entry.entryId}:${entry.contentRevision}`;
    if (automaticallyPrepared.current.has(key)) return;
    automaticallyPrepared.current.add(key);
    if (automaticallyPrepared.current.size > 64) automaticallyPrepared.current.delete(automaticallyPrepared.current.values().next().value!);
    void handleRequestTranslation(entry.entryId, entry.card?.cardTypeId ?? cardTypeId);
  }, [activeMeaningId, cardTypeId, detailIdentity, group, handleRequestTranslation, loading, revealActiveMeaning, translationLanguage]);

  React.useEffect(() => {
    if (!translationLanguage) return;
    return onDictionaryTranslationRevalidate(() => {
      if (!translationRequests.current.size) void refreshCard({ translation: true });
    }, { entryId: activeMeaningId, targetLanguageCode: translationLanguage });
  }, [activeMeaningId, refreshCard, translationLanguage]);

  // Subscribe only after the exact detail selection has been revalidated.
  const translationEntryIdsKey = JSON.stringify(noteAuthority?.scope === detailIdentity && noteAuthority.group === group
    ? group?.entries.filter(entry => entry.kind === "sense-card").map(entry => entry.entryId).sort() ?? []
    : []);
  React.useEffect(() => {
    if (!translationLanguage) return;
    const entryIds = JSON.parse(translationEntryIdsKey) as string[];
    const stops = entryIds.map(entryId => onDictionaryTranslationReady(translation => {
      if (translation.entryId === entryId && translation.targetLanguageCode === translationLanguage) {
        void refreshCard({ changed: true });
      }
    }, { entryId, targetLanguageCode: translationLanguage }));
    return () => stops.forEach(stop => stop());
  }, [detailIdentity, translationEntryIdsKey, refreshCard, translationLanguage]);

  React.useEffect(() => {
    if (!model) return;
    setTranslationStates((current) => {
      const next = { ...current };
      for (const meaning of model.meanings) {
        const identity = librarySenseCardIdentity(
          meaning.entryId,
          meaning.cardTypeId,
        );
        if (translationRequests.current.has(meaning.entryId)) continue;
        if (
          meaning.translationStatus === "pending" ||
          meaning.translationStatus === "failed"
        ) {
          next[identity] = meaning.translationStatus;
        } else if (meaning.translationStatus === "ready" && !meaning.translationNeedsPreparation && !translationRequests.current.has(meaning.entryId)) {
          delete next[identity];
        }
      }
      return next;
    });
    for (const meaning of model.meanings) {
      if (meaning.translationStatus !== "pending") continue;
      const identity = librarySenseCardIdentity(
        meaning.entryId,
        meaning.cardTypeId,
      );
      if (translationPollTimers.current[identity]) continue;
      translationPollTimers.current[identity] = window.setTimeout(
        () =>
          void handleRequestTranslation(meaning.entryId, meaning.cardTypeId),
        3000,
      );
    }
  }, [handleRequestTranslation, model]);

  React.useEffect(
    () => () => {
      translationSession.current += 1;
      for (const controller of translationRequests.current.values()) controller.abort();
      translationRequests.current.clear();
      for (const timer of Object.values(translationPollTimers.current)) {
        window.clearTimeout(timer);
      }
      translationPollTimers.current = {};
    },
    [],
  );

  const lookupErrorText = lookupError
    ? platformV2Message(interfaceLanguage, `senseCard.lookup.${lookupError}`)
    : null;
  const errorNotice =
    acceptedRefreshFailed || lookupErrorText || error ? (
      <p
        role="alert"
        className="absolute inset-x-4 bottom-4 rounded-xl border border-rose-400/50 bg-rose-950/90 px-3 py-2 text-sm text-rose-100"
      >
        {acceptedRefreshFailed ? platformV2Message(interfaceLanguage, "senseCard.learning.savedReloadFailed") : lookupErrorText ?? error}
        {lookupError || acceptedRefreshFailed ? (
          <button
            type="button"
            className="ml-3 rounded-full border border-current px-3 py-1 font-semibold"
            disabled={loading}
            onClick={() => acceptedRefreshFailed ? void retryAcceptedRefresh() : setLookupRetry((current) => current + 1)}
          >
            {platformV2Message(interfaceLanguage, "common.retry")}
          </button>
        ) : null}
      </p>
    ) : null;

  const waitingForArticle = !model && (loading || !lookupError);
  const [loadingNoticeIdentity,setLoadingNoticeIdentity] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!waitingForArticle) { setLoadingNoticeIdentity(null); return; }
    const timer = window.setTimeout(() => setLoadingNoticeIdentity(detailIdentity), 350);
    return () => window.clearTimeout(timer);
  }, [waitingForArticle,detailIdentity]);

  const previous = referenceHistory.at(-1);
  const backToArticle = previous && (
    <button type="button" className="flex shrink-0 items-center gap-2 self-start px-3 py-2 text-sm font-medium"
      onClick={() => {
        setReferenceHistory(history => history.slice(0, -1));
        setGroup(null);
        setActiveMeaningId(previous.meaningId);
        setActiveReferenceTarget(previous.target);
      }}>
      <span aria-hidden="true" className="rtl:rotate-180">←</span>
      {platformV2Message(interfaceLanguage, "features.libraryOrganization.back")}
    </button>
  );

  if (!model) {
    return (
      <div className="relative h-full min-h-0" aria-busy={waitingForArticle} data-testid={waitingForArticle ? "library-sense-card-loading" : undefined}>
        {backToArticle}
        {waitingForArticle ? loadingNoticeIdentity===detailIdentity && (
          <div className="p-5">
            <ReadPlaceholder label={platformV2Message(interfaceLanguage, "senseCard.details.loading")} multiline/>
          </div>
        ) : (
          <div
            data-testid="library-sense-card-unavailable"
            className="flex h-full items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 text-center text-sm font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400"
          >
            {platformV2Message(
              interfaceLanguage,
              "senseCard.details.unavailable",
            )}
          </div>
        )}
        {errorNotice}
      </div>
    );
  }

  const reportableEntryIds = new Set((group?.entries ?? []).flatMap(entry => entry.kind === "sense-card" && entry.reportContentRevision &&
    entry.capabilities.some(capability => capability.actionId === "report-content" && capability.target.kind === "entry") ? [entry.entryId] : []));

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {backToArticle}
      {userId && context === "library" ? <TrainingExclusionUndoNotice userId={userId} language={interfaceLanguage}/> : null}
      <div className="min-h-0 flex-1">
        <LibrarySenseCardGroup
          recentCollections={recentCollectionIds.flatMap(id => { const list = userLists.find(item => item.id === id && item.type === "user" && item.ownership !== "received"); return list ? [list] : []; })}
          recentMemberships={membershipsByEntryId}
          recentMembershipReady={membershipState === "ready" && !collectionBusyListId && !compositionBusy}
          onToggleRecentCollection={(meaning, list, included) => void handleToggleList(list, included, meaning.entryId)}
          currentCard={permittedCurrentCard}
          currentCardEntryId={permittedCurrentCard ? entryId : undefined}
          contentLanguage={group?.dictionary.sourceLanguageCode ?? contentLanguageCode}
          translationLanguage={translationLanguage??undefined}
          userId={userId}
          model={model}
          dictionaryIdInSummary={dictionaryIdInSummary}
          interfaceLanguage={interfaceLanguage}
          busyIdentity={busyIdentity}
          actionsDisabled={acceptedRefreshFailed}
          reviewButton={context === "library"}
          savedReview={savedReview ?? undefined}
          activeTrainingEntryId={trainingGuard?.entryId}
          headwordTrainingBlocked={trainingArticleProtection(trainingGuard, "", group?.headwordGroupId ?? "").headword}
          audioBusy={audioBusy}
          onPlayAudio={
            model.audioCapability ? () => void handlePlayAudio() : undefined
          }
          translationEnabled={
            Boolean(translationLanguage) && model.meanings.length > 0
          }
          translationStates={translationStates}
          collectionCounts={Object.fromEntries(
            Object.entries(membershipsByEntryId).map(
              ([meaningEntryId, lists]) => [
                meaningEntryId,
                lists.filter((list) => list.listType === "user").length,
              ],
            ),
          )}
          currentCollection={context === "library" && currentCollection ? {
            name: currentCollection.name,
            membershipState: process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true'&&currentCollection.type==='user'?(selectedMembership.status==='ready'?'ready':selectedMembership.status==='error'?'failed':'loading'):membershipState,
            includedEntryIds: process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true'&&currentCollection.type==='user'?new Set(selectedMembership.source??[]): new Set(Object.entries(membershipsByEntryId).filter(([, lists]) =>
              lists.some(list => list.listId === currentCollection.id && list.listType === currentCollection.type),
            ).map(([id]) => id)),
            editable: currentCollection.type === "user" && userLists.some(list => list.id === currentCollection.id && list.type === "user"),
            busy: Boolean(collectionBusyListId) || compositionBusy,
          } : undefined}
          onToggleCurrentCollection={context === "library" && currentCollection ? (meaning, included) => {
            if ((process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true'?selectedMembership.status!=='ready':membershipState!=="ready") || currentCollection.type !== "user" ||
              !userLists.some(list => list.id === currentCollection.id && list.type === "user")) return;
            void handleToggleList(currentCollection, included, meaning.entryId);
          } : undefined}
          activeMeaningId={activeMeaningId}
          revealActiveMeaning={revealActiveMeaning}
          onActiveMeaningChange={setActiveMeaningId}
          onRequestTranslation={(meaningEntryId, meaningCardTypeId) =>
            void handleRequestTranslation(
              meaningEntryId,
              meaningCardTypeId,
              translationStates[
                librarySenseCardIdentity(meaningEntryId, meaningCardTypeId)
              ] === "failed",
              translationSession.current, "manual",
            )
          }
          onOpenCollections={
            userId
              ? (meaning) => {
                  setCollectionStatus(null);
                  setCollectionsEntryId(meaning.entryId);
                }
              : undefined
          }
          onTrainNext={
            onTrainWord ? (meaning) => onTrainWord(meaning.entryId) : undefined
          }
          onFollowCrossReference={(target, sourceMeaningId) => {
            setReferenceHistory(history => [...history, {
              target: activeReferenceTarget, meaningId: sourceMeaningId ?? activeMeaningId,
            }]);
            if (target.targetEntryId) setActiveMeaningId(target.targetEntryId);
            setGroup(null);
            setActiveReferenceTarget(target);
          }}
          onProgressChanged={async()=>{await load();}}
          onOwnNoteSaved={showOwnNoteReceipt}
          onEditPersonal={context === "library" && onEditPersonal ? () => onEditPersonal(model.meanings.map(meaning => meaning.entryId)) : undefined}
          onCopy={canCopyMeaning ? meaning => setCopyEntryId(meaning.entryId) : undefined}
          onArchive={context === "library" && process.env.NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED === "true" && onArchived && userId ? meaning => { if (meaning.canArchive) setArchiveEntryId(meaning.entryId); } : undefined}
          onAction={(capability) => void handleAction(capability)}
          onReport={meaning => {
            if (!group) return;
            const entry = group.entries.find(candidate => candidate.kind === "sense-card" && candidate.entryId === meaning.entryId);
            if (entry?.kind !== "sense-card" || !reportableEntryIds.has(entry.entryId)) return;
            setReportSnapshot(freezeSenseCardDiagnosticSnapshot({route:context === "library" ? "library" : "training",group,entry}));
          }}
          reportableEntryIds={reportableEntryIds}
        />
      </div>
      {exclusionConfirmation && exclusionKey === exclusionConfirmation && markKnown && selectedMeaning && (
        <DialogSurface className={dialog.dialog} lang={interfaceLanguage} aria-label={getUiMessages(interfaceLanguage).cardActions.known}
          onDismiss={() => setExclusionConfirmation(null)}>
          <h2 className={dialog.title}>{getUiMessages(interfaceLanguage).cardActions.known}</h2>
          <p className={dialog.body} lang={contentLanguageCode}><strong>{model.headword}</strong> · {selectedMeaning.definition?.text}</p>
          <p className={dialog.body}>{getUiMessages(interfaceLanguage).cardActions.knownHelp} · {getUiMessages(interfaceLanguage).trainingSession.knownChoice[selectedCardTypeId === "word-to-definition" ? "direct" : "reverse"]}</p>
          <div className={dialog.actions}>
            <button type="button" className={dialog.button} autoFocus onClick={() => setExclusionConfirmation(null)}>{organizationCopy(interfaceLanguage).cancel}</button>
            <button type="button" className={`${dialog.button} ${dialog.primary}`} onClick={() => {
              setExclusionConfirmation(null);
              void handleAction(markKnown);
            }}>{getUiMessages(interfaceLanguage).cardActions.known}</button>
          </div>
        </DialogSurface>
      )}
      {copyEntryId && userId && onOpenCopied && context === "library" ? <IndependentEntryCopyDialog key={`${detailIdentity}:copy`} entryId={copyEntryId} headword={model.headword} dictionaryName={model.dictionaryName ?? ""} contentLanguageCode={contentLanguageCode} userId={userId} language={interfaceLanguage} onClose={()=>setCopyEntryId(null)} onReviewSource={()=>{copyReviewGeneration.current++;setCopyReviewRequired(true);setCopyEntryId(null);setLookupRetry(current=>current+1);}} onOpen={copy=>{setCopyEntryId(null);onOpenCopied(copy);}}/> : null}
      {archiveEntryId && userId && context === "library" ? <AuthorEntryArchiveDialog key={detailIdentity} entryId={archiveEntryId} headword={model.headword} userId={userId} language={interfaceLanguage} onCancel={() => setArchiveEntryId(null)} onArchived={() => { setArchiveEntryId(null); onArchived?.(archiveEntryId); }} /> : null}
      {reportSnapshot ? <SenseCardReportSheet snapshot={reportSnapshot} interfaceLanguage={interfaceLanguage} onClose={() => setReportSnapshot(null)} /> : null}
      {activeCompositionTarget && <CollectionCompositionConfirmation controller={composition} collectionName={activeCompositionTarget.list.name} locale={interfaceLanguage}/>}
      {activeCompositionTarget && !collectionsMeaning && (
        <CollectionAdditionRecovery controller={composition} locale={interfaceLanguage} className="px-4 py-2" />
      )}
      <LibraryCollectionsPicker
        open={Boolean(collectionsMeaning)}
        headword={model.headword}
        definition={collectionsMeaning?.definition?.text ?? ""}
        interfaceLanguage={interfaceLanguage}
        userLists={userLists}
        memberships={
          collectionsMeaning
            ? (membershipsByEntryId[collectionsMeaning.entryId] ?? [])
            : []
        }
        busyListId={collectionBusyListId ?? (compositionBusy ? activeCompositionTarget?.list.id ?? null : null)}
        membershipState={membershipState}
        onRetryMemberships={() => { setCollectionStatus(null); void refreshMemberships(); }}
        status={collectionStatus}
        saveRecovery={activeCompositionTarget && <CollectionAdditionRecovery controller={composition} locale={interfaceLanguage} />}
        onClose={() => setCollectionsEntryId(null)}
        onToggleList={(list, included) => void handleToggleList(list, included)}
        onCreateList={(name) => void handleCreateList(name)}
        onOpenListMembership={onOpenListMembership}
      />
      {context === "library" && !collectionsMeaning && collectionStatus ? <p
        role={collectionStatus === platformV2Message(interfaceLanguage, "senseCard.collections.failed") ? "alert" : "status"}
        className={collectionStatus === platformV2Message(interfaceLanguage, "senseCard.collections.failed") ? "px-4 py-2 text-sm text-[var(--practice-text-muted)]" : "sr-only"}>{collectionStatus}</p> : null}
      {context !== "library" && savedReview && !errorNotice ? <p role="status" aria-live="polite" aria-atomic="true"
        className="shrink-0 px-4 py-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
        {platformV2Message(interfaceLanguage, "senseCard.learning.reviewSaved", {
          rating: platformV2Message(interfaceLanguage, savedReview.messageKey),
        })}
      </p> : null}
      {errorNotice}
    </div>
  );
}
