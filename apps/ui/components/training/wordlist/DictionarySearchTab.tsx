"use client";
import { usePrimaryTranslationLanguage } from "@/components/practice/article/AdditionalCardTranslation";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { searchResultArticle } from "@/lib/languages/nounArticle";
import {
  LibraryAssistantMeaning,
  usePublishLibraryAssistantContext,
  type AssistantArticleSelection,
} from "./GlobalAssistantContext";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import {ActionButton} from "@/components/practice/ui/ActionButton";
import {vocabularySelectionActive} from "@/lib/vocabulary/selection";
import {openSearchChat,type SearchChat} from "./lastSearchChat";
import { useAssistantAccess } from "./useAssistantAccess";
import {PersonalCardAssistant,type AssistantSnapshot} from "./PersonalCardAssistant";
import {searchRecoveryCopy} from "./searchRecoveryCopy";
import {ChoiceSelect} from "@/components/library/organization/ChoiceSelect";
import {SearchField} from "@/components/practice/ui/SearchField";
import {formatLibraryCounts} from "@/lib/platform/libraryCountLabel";
import { languageAutonym } from "@/lib/languages/languageDisplayName";
import { AssistantDestinationCard } from "./AssistantDestinationCard";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";

import {useRecentLibraryScopes} from "./useRecentLibraryScopes";
import {recentLibraryScopeKey,type RecentLibraryScope} from "./recentLibraryScopes";
import {materialKindSummary} from "@/components/practice/vocabulary/MaterialKindSelection";
import {localizedSection} from "@/lib/i18n/catalog";
import { WordsKnownFlow } from "./WordsKnownFlow";
import { onPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import type { WordsKnownAction } from "@/lib/platform/wordsKnownClient";
import {WordsBulkDialog} from "./WordsBulkDialog";
import { LibraryGamesBar, SelectionGamesEntry } from "./LibraryGamesEntry";
import {emptyBulkArticleSelection,reconcileBulkArticleSelection,setBulkArticlesSelected} from "./bulkArticleSelection";
import {ActionMenu} from "@/components/practice/ui/ActionMenu";
import {LibrarySortControl} from "@/components/practice/library/LibrarySortControl";
import {librarySelectionToTraining,type LibraryTrainingHandoff} from "@/lib/vocabulary/libraryTrainingHandoff";
import {useOnboardingQueryLocked} from "@/components/onboarding/Onboarding";
import { dictionarySourceProfile } from "@/lib/dictionary/sourceProfile";
import { useLibraryMaterialSelection } from "@/components/practice/material/useLibraryMaterialSelection";
import {
  formatUiMessage,
  formatUiCount,
  getPartOfSpeechLabel,
  getUiMessages,
} from "@/lib/uiMessages";

import type { AssistantAllowanceKind } from "@/lib/platform/assistantAllowanceContract";
import React from "react";
import { LibraryCategoryResults } from "./LibraryCategoryResults";
import type { LibraryMaterialScope } from "@/lib/platform/librarySearchScope";
import { LibraryPresentationContext } from "@/components/practice/library/LibraryPresentationContext";
import { LIBRARY_PAGE_SIZE } from "@/lib/platform/libraryPagination";
import { BookOpen,Sparkles,SlidersHorizontal, ChevronDown, ChevronLeft, ChevronRight, FileText, Folder, Play, Plus, Check, CircleCheck, CircleMinus, Layers, ListChecks, FolderPlus, X, History, RotateCcw } from "lucide-react";
import { LibraryResultList, LibraryResultRow } from "@/components/practice/library/LibraryResultList";
import { AccountLibraryFilters } from "@/components/practice/library/AccountLibraryFilters";
import {SelectedCollectionSourceStatus,collectionSourceMessage,type CollectionSourceRead} from '@/components/library/sharing/SelectedCollectionSourceStatus';
import { EMPTY_LIBRARY_ENTRY_FILTERS } from "@/lib/platform/librarySearchScope";
import { LIBRARY_PART_LABELS } from "@/components/practice/library/LibraryFilters";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import workspace from "@/components/practice/library/libraryWorkspace.module.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAvailableDictionarySources,
  fetchAvailableLearningLanguages,
  fetchDictionaryEntryById,
} from "@/lib/trainingService";
import type {
  AvailableDictionarySource,
  AvailableLearningLanguage,
  DictionaryEntry,
  EntryLearningListMembership,
  WordListSummary,
} from "@/lib/types";
import { hidePerfectParticiple } from "@/lib/definitionFormat";
import { getAllMeanings } from "@/lib/wordUtils";
import { useAssistantShortcut } from "@/components/navigation/AssistantShortcutContext";
import { SenseCardHeaderAction } from "../SenseCardChrome";
import { WordDetailsCloseProvider } from "../WordDetailsHeader";
import { authorEntryArchiveCopy } from "@/lib/platform/authorEntryArchiveCopy";
import { useLibraryMobile } from "./useLibraryMobile";
import { WordDetailDrawer } from "./WordDetailDrawer";
import { LibraryWordDetail } from "../library-v2/LibraryWordDetail";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { LibraryHeadwordGroupResultsList } from "./LibraryHeadwordGroupResultsList";
import {openPersonalEditor} from "./personalSaveRecovery";
import {CollectionAddition} from "./CollectionAddition";
import {usePersonalCardDrafts,hasDraftChanges,type PersonalCardDraft} from "./usePersonalCardDrafts";
import {personalCardCopy} from "./personalCardCopy";
import { PersonalDictionaryEntryDraft } from "./PersonalDictionaryEntryDraft";
import { useLibrarySearchLifecycle } from "./useLibrarySearchLifecycle";
import type { LibraryHeadwordGroupResult } from "./libraryHeadwordGroupResults";
import {
  createDictionarySearchTabState,
  type DictionarySearchTabState,
} from "./dictionarySearchTabState";

export {
  createDictionarySearchTabState,
  type DictionarySearchTabState,
} from "./dictionarySearchTabState";

type Props = {
  open: boolean;
  preload?: boolean;
  userId: string;
  language: string;
  translationLang: string | null;
  interfaceLanguage: OnboardingLanguage;
  userLists: WordListSummary[];
  collections?: WordListSummary[];
  collectionSourceRead?: CollectionSourceRead;
  collectionAction?: React.ReactNode;
  viewedListId: string | null;
  viewedList: WordListSummary | null;
  viewedListName: string;
  reloadLists: () => Promise<void>;
  notifyListsUpdated: () => void;
  onOpenListMembership?: (membership: EntryLearningListMembership) => void;
  onTrainSelection?:(selection:LibraryTrainingHandoff)=>void;
  onTrainWord?: (wordId: string) => void;
  autoFocusQuery?: boolean;
  premiumOfferOpen?: boolean;
  onExplorePremium?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
  searchState: DictionarySearchTabState;
  onSearchStateChange: React.Dispatch<
    React.SetStateAction<DictionarySearchTabState>
  >;
};

const languageLabel = languageAutonym;

const firstDefinition = (entry: DictionaryEntry, fallback: string) => {
  const meaning = getAllMeanings(entry.raw, fallback)[0] as
    { definition?: string; context?: string; examples?: unknown } | undefined;
  const definition = (
    hidePerfectParticiple(meaning?.definition ?? "") ?? ""
  ).trim();
  if (definition) return definition;
  if (meaning?.context?.trim()) return meaning.context.trim();
  return fallback;
};

const meaningLabel = (entry: DictionaryEntry, language: OnboardingLanguage) => {
  const raw = entry.raw as Record<string, unknown>;
  const metadata = raw?._metadata as Record<string, unknown> | undefined;
  const meaningId =
    typeof raw?.meaning_id === "number" || typeof raw?.meaning_id === "string"
      ? raw.meaning_id
      : typeof metadata?.meaning_id === "number" ||
          typeof metadata?.meaning_id === "string"
        ? metadata.meaning_id
        : null;
  return meaningId
    ? formatUiMessage(getUiMessages(language).library.meaningOrdinal, {
        ordinal: meaningId,
      })
    : formatUiCount(language, 1, getUiMessages(language).library, "meaning");
};

const dictionaryLabel = (entry: DictionaryEntry) => {
  if (entry.dictionary_name) return entry.dictionary_name;
  const raw = entry.raw as Record<string, unknown>;
  const metadata = raw?._metadata as Record<string, unknown> | undefined;
  if (typeof metadata?.dictionary_name === "string") {
    return metadata.dictionary_name;
  }
  return dictionarySourceProfile().displayName;
};

const searchMatchLabel = (entry: DictionaryEntry, fallback: string) =>
  entry.search_match_label ?? fallback;

function collectionOwnership(list: WordListSummary | undefined, fallback: RecentLibraryScope["collectionOwnership"]) {
  if (!list) return fallback;
  return list.type === "curated" ? null : list.ownership ?? "owned";
}

export function DictionarySearchTab({
  open,
  preload = false,
  userId,
  language,
  translationLang,
  interfaceLanguage,
  userLists,
  collections,
  collectionSourceRead,
  collectionAction,
  viewedListId: defaultViewedListId,
  viewedList: defaultViewedList,
  viewedListName: defaultViewedListName,
  reloadLists,
  notifyListsUpdated,
  onOpenListMembership,
  onTrainWord,onTrainSelection,
  autoFocusQuery,
  premiumOfferOpen,
  onExplorePremium,
  searchState,
  onSearchStateChange,
}: Props) {

  const [categoryTabsHost, setCategoryTabsHost] = useState<HTMLDivElement | null>(null);
  const [categoryCountHost, setCategoryCountHost] = useState<HTMLSpanElement | null>(null);
  React.useEffect(()=>{
    if(!categoryCountHost)return;
    const update=()=>setCategoryCountText(categoryCountHost.querySelector("[data-count-detail]")?.getAttribute("data-count-detail") || categoryCountHost.textContent || "");
    const observer=new MutationObserver(update);observer.observe(categoryCountHost,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["data-count-detail"]});update();
    return ()=>observer.disconnect();
  },[categoryCountHost]);
  const categoryAppearance = "plain" as const;
  const [categoryRevision, setCategoryRevision] = useState(0);
  const [entryRevision, setEntryRevision] = useState(0);
  const [categoryAwaitingAuthorization, setCategoryAwaitingAuthorization] = useState(false);
  const [categoryHasResults, setCategoryHasResults] = useState(false);
  const [categoryBulkCount,setCategoryBulkCount]=useState<number|null>(null);
  const presentation = React.useContext(LibraryPresentationContext);
  const {
    query,
    applyListFilter,
    wordResults,
    groupResults,
    groupPageCursors,
    groupHasMore,
    groupTotal,
    meaningTotal,
    selectedHeadwordGroupId,
    wordTotal,
    page,
    languageCode,
    dictionaryId,
    detailSelection: selectedDetail,
    mobileDetailOpen,
  } = searchState;
  const filterCollections = collections ?? [...userLists,...(defaultViewedList ? [defaultViewedList] : [])].filter((item,index,items)=>items.findIndex(other=>other.id===item.id)===index);
  const viewedList = searchState.collectionId ? filterCollections.find(item=>item.id===searchState.collectionId) ?? null : defaultViewedList;
  const viewedListId = searchState.collectionId ?? defaultViewedListId;
  const selectedSourceRead=collectionSourceRead?.collectionId===viewedListId?collectionSourceRead:undefined;
  const useViewedListFilter = applyListFilter && Boolean(viewedListId);
  const unresolvedSource = useViewedListFilter && selectedSourceRead && selectedSourceRead.status !== "ready";
  const sourceUnavailable = useViewedListFilter && selectedSourceRead?.status === "unavailable";
  // An editor receipt is independent of the current list. Its article preview is not.
  const detailSelection = unresolvedSource && !selectedDetail?.addition && !selectedDetail?.importedCollection
    ? null : selectedDetail;
  const viewedListName = viewedList?.name ?? (searchState.collectionId ? '' : defaultViewedListName);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [countAnchor, setCountAnchor] = useState<HTMLButtonElement | null>(null);
  const [categoryCountText,setCategoryCountText]=useState("");
  const draftShelf = usePersonalCardDrafts(userId,languageCode ?? language);
  const personalDraft = draftShelf.active;
  const [browseDraftsExpanded,setBrowseDraftsExpanded] = useState(true);
  const [searchDraftsExpanded,setSearchDraftsExpanded] = useState(true);
  const searchTerm = query.trim().toLocaleLowerCase();
  useEffect(() => { setSearchDraftsExpanded(true); }, [searchTerm]);
  const draftsExpanded = searchTerm ? searchDraftsExpanded : browseDraftsExpanded;
  const setDraftsExpanded = searchTerm ? setSearchDraftsExpanded : setBrowseDraftsExpanded;
  const [assistantHost,setAssistantHost] = useState<HTMLDivElement|null>(null);
  const [draftClosed,setDraftClosed] = useState(false);
  const [assistantOpen,setAssistantOpen] = useState(false);
  const [editLoadFailed,setEditLoadFailed] = useState(false);
  const mobile = useLibraryMobile();
  const [scopeAnchor, setScopeAnchor] = useState<HTMLButtonElement | null>(null);
  const closeCount = () => { setCountAnchor(null); countAnchor?.focus({preventScroll:true}); };
  const [availableLanguages, setAvailableLanguages] = useState<
    AvailableLearningLanguage[]
  >([]);
  const [dictionarySources, setDictionarySources] = useState<
    AvailableDictionarySource[]
  >([]);
  const onboardingQueryLocked=useOnboardingQueryLocked();
  const draftRowButtons = useRef(new Map<string, HTMLButtonElement>());
  const resultsRegion = useRef<HTMLDivElement>(null);
  const receiptFocus = useRef<HTMLDivElement>(null);
  const returnFromReceipt = useRef<{key?:string}>();
  React.useLayoutEffect(() => {
    const target = returnFromReceipt.current;
    if (!target || mobileDetailOpen || detailSelection?.importedCollection || detailSelection?.addition) return;
    returnFromReceipt.current = undefined;
    const row = target.key && draftRowButtons.current.get(target.key);
    (row || resultsRegion.current)?.focus();
  }, [mobileDetailOpen, detailSelection]);
  React.useLayoutEffect(() => {
    if (open && (!mobile || mobileDetailOpen)) receiptFocus.current?.focus({preventScroll:true});
  }, [open, mobile, mobileDetailOpen, detailSelection?.entryId, detailSelection?.importedCollection?.id]);
  const queryRef = useRef<HTMLInputElement | null>(null);
  const latestDetailRequestRef = useRef(0);
  const copyToOpen = useRef<{entryId:string; dictionaryId:string; userId:string} | null>(null);
  const pageSize = LIBRARY_PAGE_SIZE;
  const updateSearchState = useCallback(
    (patch: Partial<DictionarySearchTabState>) => {
      copyToOpen.current = null;
      onSearchStateChange((current) => ({ ...current, ...patch }));
    },
    [onSearchStateChange],
  );

  const keepDictionaryScope = Boolean(dictionaryId && dictionaryId === searchState.assistantDictionaryId);
  const searchEnabled = open || preload;
  const searchLanguage = languageCode ?? language;
  const searchTranslation = usePrimaryTranslationLanguage(searchLanguage, translationLang);
  const material = useLibraryMaterialSelection(
    searchEnabled,
    searchLanguage,
    interfaceLanguage,
  );
  const materialEnabled = Boolean(material);
  const categorySearchActive = materialEnabled && Boolean(query.trim());
  const materialCopy = getUiMessages(interfaceLanguage).materialPreferences;
  const copy = getUiMessages(interfaceLanguage).library;
  const number = (value: number) =>
    new Intl.NumberFormat(interfaceLanguage).format(value);
  const scopeLanguages = material ? material.languages : availableLanguages;
  const scopeDictionaries = material
    ? material.dictionaries
    : dictionarySources;
  const searchMaterialReady =
    (!material && (!keepDictionaryScope || scopeDictionaries.some(item=>item.id===dictionaryId))) ||
    (material?.status === "ready" &&
      material.currentLanguageAllowed &&
      (!dictionaryId ||
        scopeDictionaries.some((item) => item.id === dictionaryId)));

  const selectedDictionary = scopeDictionaries.find(
    (source) => source.id === dictionaryId,
  );
  const sourceLabel = selectedDictionary?.name ?? (keepDictionaryScope ? copy.dictionarySource : copy.allSources);
  const trainSelection = searchMaterialReady && (!applyListFilter || (viewedList && viewedList.id === viewedListId))
    ? onTrainSelection : undefined;
  const selectedGroupResult = useMemo(
    () => unresolvedSource ? null :
      groupResults.find(
        (result) => result.headwordGroupId === selectedHeadwordGroupId,
      ) ?? null,
    [groupResults, selectedHeadwordGroupId, unresolvedSource],
  );
  const hasPersonalChanges = !!personalDraft && hasDraftChanges(personalDraft);
  const personalEditing = personalDraft !== null && !detailSelection && !draftClosed;
  const editingRef = useRef(false);
  editingRef.current = personalEditing;
  const visibleDraftKey = useRef<string | undefined>();
  visibleDraftKey.current = personalEditing ? personalDraft?.sessionKey : undefined;
  const editScope = useRef("");
  editScope.current = JSON.stringify([userId, searchLanguage, detailSelection?.entryId]);
  useEffect(() => { setDraftClosed(true); setAssistantOpen(false); }, [userId,searchLanguage]);
  useEffect(() => { if (!personalEditing) setAssistantOpen(false); }, [personalEditing]);
  const editPersonal = async (ids:string[]) => {
    const existing = draftShelf.drafts.find(draft => draft.initialSenses?.some(sense => sense.entryId && ids.includes(sense.entryId)));
    if (existing) {
      draftShelf.update(existing.sessionKey, {focusedEntryId:ids[0]});
      draftShelf.open(existing);
      setDraftClosed(false);
      editingRef.current = true;
      updateSearchState({detailSelection:null,selectedHeadwordGroupId:null,mobileDetailOpen:true});
      return;
    }
    const scope = editScope.current;
    setEditLoadFailed(false);
    const current = await openPersonalEditor(userId,ids[0]).catch(() => null);
    if (scope !== editScope.current) return;
    if (!current) { setEditLoadFailed(true); return; }
    const {snapshot,recovery} = current;
    setDraftClosed(false);
    editingRef.current = true;
    draftShelf.open({sessionKey:ids[0],focusedEntryId:ids[0],anchorEntryId:ids[0],word:snapshot.word,definition:snapshot.senses[0].definition,
      partOfSpeech:snapshot.partOfSpeech,article:snapshot.article,kind:snapshot.kind,initialSenses:snapshot.senses,baseline:snapshot,recovery});
    updateSearchState({detailSelection:null,selectedHeadwordGroupId:null,mobileDetailOpen:true});
  };
  const closeAfterArchive = React.useRef(false);
  const projectGroupSelection = useCallback(
    (
      current: DictionarySearchTabState,
      nextGroups: LibraryHeadwordGroupResult[],
    ) => {
      if (editingRef.current && !current.detailSelection) return {detailSelection:null,selectedHeadwordGroupId:null};
      if (closeAfterArchive.current) {
        closeAfterArchive.current = false;
        return { selectedHeadwordGroupId: null, detailSelection: null };
      }
      const selectedStillVisible = nextGroups.find(
        (group) => current.detailSelection
          ? group.group.entries.some(entry => (entry.kind === "sense-card" ? entry.entryId : entry.crossReferenceId) === current.detailSelection?.entryId)
          : group.headwordGroupId === current.selectedHeadwordGroupId,
      );
      const selected = selectedStillVisible ?? nextGroups[0] ?? null;
      const currentDetail = current.detailSelection;
      const searchQuery = current.query.trim().normalize("NFC");
      // Form matches belong to the current query. Keep a card selected from
      // this query through refreshes, and follow a new query within its article.
      const followNewFormMatch = selectedStillVisible?.matchedForm && currentDetail &&
        currentDetail.searchQuery !== searchQuery &&
        (!current.mobileDetailOpen || currentDetail.searchQuery !== undefined) &&
        !currentDetail.openingFromNavigation;
      return {
        selectedHeadwordGroupId:
          current.detailSelection && !selectedStillVisible
            ? current.selectedHeadwordGroupId
            : (selected?.headwordGroupId ?? null),
        detailSelection:
          (followNewFormMatch ? null : currentDetail) ??
          (selected
            ? {
                searchQuery,
                entryId: selected.selectedEntryId,
                headword: selected.headword,
                contentLanguageCode:
                  selected.group.dictionary.sourceLanguageCode,
              }
            : null),
      };
    },
    [],
  );
  const [archiveStatus, setArchiveStatus] = React.useState(false);
  const {
    loading: searchLoading,
    error: searchError,
    hasCurrentResults,
    isPartial,
    runSearch,
    refresh: refreshLegacySearch,
    invalidateFreshness,
  } = useLibrarySearchLifecycle({
    state: searchState,
    setState: onSearchStateChange,
    open,
    readiness: {
      active: searchEnabled && !categorySearchActive && !sourceUnavailable,
      ready: searchMaterialReady && !sourceUnavailable,
      materialEnabled,
      defaultFilters: materialEnabled ? EMPTY_LIBRARY_ENTRY_FILTERS : undefined,
    },
    scope: {
      userId,
      contentLanguageCode: searchLanguage,
      translationLanguageCode: searchTranslation,
      dictionaryId,
      query,
      page,
      collectionId: useViewedListFilter ? viewedListId : null,
      collectionType: useViewedListFilter ? viewedList?.type ?? selectedSourceRead?.type ?? "curated" : null,
      materialRevision: material?.revision,
    },
    copy,
    projectGroupSelection,
  });
  const applyCategoryWordResults = useCallback((results: LibraryHeadwordGroupResult[]) => {
    const target = copyToOpen.current;
    const destination = target?.userId === userId && target.dictionaryId === dictionaryId
      ? results.find(row => row.group.dictionary.dictionaryId === target.dictionaryId &&
          row.group.entries.some(entry => entry.kind === "sense-card" && entry.entryId === target.entryId))
      : undefined;
    if (destination) copyToOpen.current = null;
    onSearchStateChange(current => ({
      ...current, groupResults:results,
      ...(destination && target ? {
        selectedHeadwordGroupId: destination.headwordGroupId, mobileDetailOpen:true,
        detailSelection:{entryId:target.entryId,headword:destination.headword,contentLanguageCode:destination.group.dictionary.sourceLanguageCode},
      } : projectGroupSelection(current,results)),
    }));
  }, [onSearchStateChange,projectGroupSelection,userId,dictionaryId]);
  const refreshSearch = useCallback(() => {
    refreshLegacySearch();
    setCategoryRevision(current => current + 1);
  }, [refreshLegacySearch]);
  const categoryMaterial = useMemo<LibraryMaterialScope | undefined>(() => searchState.labelId
    ? { kind: "label", id: searchState.labelId }
    : useViewedListFilter && viewedListId ? { kind: "collection", id: viewedListId, collectionType: viewedList?.type === "user" || selectedSourceRead?.type === "user" ? "user" : "curated",
      ...(searchState.collectionProgress && {progress:searchState.collectionProgress}),
      ...(searchState.collectionContains && {contains:searchState.collectionContains}) }
    : undefined, [searchState.labelId, useViewedListFilter, viewedListId, viewedList?.type, selectedSourceRead?.type, searchState.collectionProgress, searchState.collectionContains]);
  const collectionFacet = categoryMaterial?.kind === "collection" &&
    Boolean(categoryMaterial.contains || (categoryMaterial.progress && categoryMaterial.progress !== "all"));
  const collectionCopy = localizedSection("collectionWords")[interfaceLanguage];
  const facetLabel = collectionFacet && categoryMaterial?.kind === "collection"
    ? [categoryMaterial.progress && categoryMaterial.progress !== "all" ? collectionCopy[categoryMaterial.progress] : null,
       categoryMaterial.contains].filter(Boolean).join(" · ") : null;
  const clearCollectionFacet = () => {
    updateSearchState({collectionProgress:"all", collectionContains:undefined,
      page:1,groupPageCursors:[null],groupHasMore:false,groupTotal:null,meaningTotal:null,groupResults:[],
      selectedHeadwordGroupId:null,detailSelection:null,mobileDetailOpen:false});
    refreshSearch();
  };
  const openGroupDetail = useCallback(
    (result: LibraryHeadwordGroupResult) => {
      updateSearchState({
        selectedHeadwordGroupId: result.headwordGroupId,
        detailSelection: {
          searchQuery: query.trim().normalize("NFC"),
          entryId: result.selectedEntryId,
          headword: result.headword,
          contentLanguageCode: result.group.dictionary.sourceLanguageCode,
        },
        mobileDetailOpen: true,
      });
      if (presentation?.filterPlacement === "panel") setFiltersOpen(false);
    },
    [query, updateSearchState, presentation?.filterPlacement],
  );
  const openEntryDetail = useCallback(
    async (entry: DictionaryEntry) => {
      const requestId = latestDetailRequestRef.current + 1;
      latestDetailRequestRef.current = requestId;
      updateSearchState({
        detailSelection: {
          entryId: entry.id,
          headword: entry.headword,
          contentLanguageCode: entry.language_code ?? searchLanguage,
        },
        mobileDetailOpen: true,
      });
      if (presentation?.filterPlacement === "panel") setFiltersOpen(false);

      const hydrated = await fetchDictionaryEntryById(entry.id, userId);
      if (!hydrated || latestDetailRequestRef.current !== requestId) return;
      onSearchStateChange((current) => ({
        ...current,
        detailSelection: {
          entryId: hydrated.id,
          headword: hydrated.headword,
          contentLanguageCode: hydrated.language_code ?? searchLanguage,
        },
        wordResults: current.wordResults.map((item) =>
          item.id === hydrated.id ? { ...item, ...hydrated } : item,
        ),
      }));
    },
    [onSearchStateChange, searchLanguage, updateSearchState, userId, presentation?.filterPlacement],
  );

  useEffect(() => {
    if (!searchEnabled || searchState.languageCode) return;
    updateSearchState({ languageCode: language });
  }, [language, searchEnabled, searchState.languageCode, updateSearchState]);

  useEffect(() => {
    if (!searchEnabled || materialEnabled) return;
    let cancelled = false;
    const loadSearchScope = async () => {
      try {
        const languages = await fetchAvailableLearningLanguages(userId);
        if (!cancelled) setAvailableLanguages(languages);
      } catch {
        if (!cancelled) setAvailableLanguages([]);
      }
    };
    void loadSearchScope();
    return () => {
      cancelled = true;
    };
  }, [searchEnabled, userId, materialEnabled]);

  useEffect(() => {
    if (!searchEnabled || materialEnabled || !searchLanguage) return;
    let cancelled = false;
    const loadSources = async () => {
      const sources = await fetchAvailableDictionarySources({
        userId,
        languageCode: searchLanguage,
      });
      if (!cancelled) {
        setDictionarySources(sources);
        if (
          dictionaryId &&
          !keepDictionaryScope && !sources.some((source) => source.id === dictionaryId)
        ) {
          updateSearchState({
            dictionaryId: null,
            page: 1,
            groupPageCursors: [null],
            groupHasMore: false,
          });
        }
      }
    };
    void loadSources();
    return () => {
      cancelled = true;
    };
  }, [
    dictionaryId,
    searchEnabled,
    searchLanguage,
    updateSearchState,
    userId,
    materialEnabled,
    keepDictionaryScope,
  ]);

  const activeLanguage = material?.languages[0]?.code;
  const materialReady = material?.status === "ready";
  const selectedSourceAvailable =
    !dictionaryId || scopeDictionaries.some((item) => item.id === dictionaryId);
  useEffect(() => {
    if (!searchEnabled || !materialReady || useViewedListFilter || keepDictionaryScope) return;
    if (!material?.currentLanguageAllowed && activeLanguage) {
      updateSearchState({
        languageCode: activeLanguage,
        dictionaryId: null,
        page: 1,
        groupPageCursors: [null],
        groupHasMore: false,
      });
    } else if (!selectedSourceAvailable) {
      updateSearchState({
        dictionaryId: null,
        page: 1,
        groupPageCursors: [null],
        groupHasMore: false,
      });
    }
  }, [
    searchEnabled,
    materialReady,
    material?.currentLanguageAllowed,
    activeLanguage,
    keepDictionaryScope,
    selectedSourceAvailable,
    useViewedListFilter,
    updateSearchState,
  ]);

  useEffect(() => {
    if (!autoFocusQuery || onboardingQueryLocked) return;
    const raf = window.requestAnimationFrame(() => {
      queryRef.current?.focus();
      queryRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [autoFocusQuery,onboardingQueryLocked]);

  const resetLookup = () => {
    updateSearchState(createDictionarySearchTabState());
  };
  const hasResettableLookupState = Boolean(
    query.trim() ||
    applyListFilter ||
    page !== 1 ||
    detailSelection ||
    groupResults.length ||
    wordResults.length ||
    wordTotal,
  );
  const resultScopeLabel = searchState.labelId ? searchState.labelName ?? copy.allSources : useViewedListFilter
    ? viewedListName || (selectedSourceRead?collectionSourceMessage(interfaceLanguage,selectedSourceRead.status):copy.noSources)
    : sourceLabel;
  const groupedSearchActive = materialEnabled || !useViewedListFilter;
  const bulkScopeKey = JSON.stringify([userId,material?.revision,searchLanguage,query,searchState.searchCategory,categoryMaterial,dictionaryId,searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS]);
  const [bulkSelection,setBulkSelection]=useState(()=>emptyBulkArticleSelection(userId,bulkScopeKey));
  const [bulkMode,setBulkMode]=useState(false);
  const [bulkAll,setBulkAll]=useState(false);
  const [bulkDialogScope,setBulkDialogScope]=useState<string|null>(null);
  const [knownDialog, setKnownDialog] = useState<{scope:string;action:WordsKnownAction} | null>(null);
  const [bulkNotice,setBulkNotice]=useState<string|null>(null);
  const currentBulk=reconcileBulkArticleSelection(bulkSelection,userId,bulkScopeKey);
  const bulkCopy=getUiMessages(interfaceLanguage).wordsBulk;
  const browseReadDiscarded = !query.trim() && Boolean(searchError) && !hasCurrentResults && groupResults.length === 0;
  const resetBulkSelection = useCallback(() => {
    setBulkSelection(emptyBulkArticleSelection(userId, bulkScopeKey));
    setBulkMode(false);
    setBulkAll(false);
    setBulkDialogScope(null);
    setKnownDialog(null);
    setBulkNotice(null);
  }, [userId, bulkScopeKey]);
  const countButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) return;
    setKnownDialog(null);
    setScopeAnchor(null);
    setCountAnchor(null);
    setFiltersOpen(false);
  }, [open]);
  React.useLayoutEffect(() => {
    resetBulkSelection();
    if (browseReadDiscarded) setCountAnchor(null);
  }, [resetBulkSelection, browseReadDiscarded]);
  const resetCategoryAccess = useCallback((reason?: "search-start") => {
    ++latestDetailRequestRef.current;
    onSearchStateChange(current => ({
      ...current, groupResults: [], wordResults: [], selectedHeadwordGroupId: null,
      // A personal draft and its saved-addition handoff are independent of
      // the selected collection's search results. Keep their mobile drawer open.
      ...(editingRef.current || current.detailSelection?.addition || current.detailSelection?.importedCollection ||
          (reason === "search-start" && current.detailSelection?.openingFromNavigation)
        ? {} : { detailSelection: null, mobileDetailOpen: false }),
    }));
    setCategoryAwaitingAuthorization(true);
    setCategoryBulkCount(null);
    setCountAnchor(null);
    resetBulkSelection();
  }, [onSearchStateChange, resetBulkSelection]);
  React.useLayoutEffect(() => {
    if (sourceUnavailable) {
      invalidateFreshness();
      resetCategoryAccess();
    }
  }, [sourceUnavailable, invalidateFreshness, resetCategoryAccess]);
  React.useEffect(()=>{if(!bulkNotice)return;const timer=window.setTimeout(()=>setBulkNotice(null),4000);return()=>window.clearTimeout(timer);},[bulkNotice]);
  const bulkRequest=useMemo(()=>({groups:[...currentBulk.articleIds].sort(),all:bulkAll,category:categorySearchActive ? "headwords" as const : "browse" as const,query,language:searchLanguage,
    dictionaryIds:categoryMaterial ? null : dictionaryId ? [dictionaryId] : null,
    filters:searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS,...(categoryMaterial?{material:categoryMaterial}:{})}),
    [bulkAll,currentBulk.articleIds,query,searchLanguage,dictionaryId,searchState.entryFilters,categoryMaterial,categorySearchActive]);
  const categoryHeadwords=categorySearchActive && (searchState.searchCategory ?? 'headwords')==='headwords';
  const canBulk=groupedSearchActive && (!categorySearchActive || (categoryHeadwords && categoryBulkCount!==null));
  const bulkTotal=categorySearchActive ? categoryBulkCount : groupTotal;
  const bulkCountLabel=bulkNotice ?? (bulkMode ? formatUiMessage(bulkAll ? (currentBulk.articleIds.size ? bulkCopy.allExceptShort : bulkCopy.allShort) : bulkCopy.selectedShort,{count:number(bulkAll ? (currentBulk.articleIds.size || (bulkTotal ?? 0)) : currentBulk.articleIds.size)}) : null);
  const pageIds=groupResults.filter(result=>result.meaningCount>0).map(result=>result.headwordGroupId);
  const pageSelected=pageIds.length>0 && pageIds.every(id=>bulkAll ? !currentBulk.articleIds.has(id) : currentBulk.articleIds.has(id));
  const setSelected=(ids:string[],selected:boolean)=>setBulkSelection(previous=>setBulkArticlesSelected(reconcileBulkArticleSelection(previous,userId,bulkScopeKey),ids,bulkAll ? !selected : selected));
  const {items:recentItems,ready:recentReady,remember:rememberScope}=useRecentLibraryScopes(userId);
  const historyScope=useMemo<RecentLibraryScope>(()=>({query:'',languageCode:searchLanguage,
    dictionaryId:categoryMaterial ? null : dictionaryId,collectionId:categoryMaterial?.kind==='collection'?categoryMaterial.id:null,
    collectionOwnership:categoryMaterial?.kind==='collection' && categoryMaterial.collectionType === 'user'
      ? (viewedList?.ownership==='received' || searchState.collectionOwnership==='received' ? 'received' : 'owned') : null,
    labelId:categoryMaterial?.kind==='label'?categoryMaterial.id:null,labelName:categoryMaterial?.kind==='label'?searchState.labelName ?? null:null,
    sourceName:resultScopeLabel,filters:searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS,category:'headwords'}),
    [searchLanguage,categoryMaterial,dictionaryId,viewedList?.ownership,searchState.collectionOwnership,searchState.labelName,resultScopeLabel,searchState.entryFilters]);
  const rememberHistory=useCallback(()=>{if(open && recentReady && !unresolvedSource && !collectionFacet)rememberScope(historyScope);},[open,recentReady,unresolvedSource,rememberScope,historyScope,collectionFacet]);
  React.useEffect(()=>{if(!categorySearchActive && hasCurrentResults && !searchLoading && !searchError && searchMaterialReady)rememberHistory();},[categorySearchActive,hasCurrentResults,searchLoading,searchError,searchMaterialReady,rememberHistory]);
  const completeCategorySearch = useCallback(() => {
    setCategoryAwaitingAuthorization(false);
    onSearchStateChange(current => current.detailSelection?.openingFromNavigation
      ? { ...current, detailSelection: { ...current.detailSelection, openingFromNavigation: false } }
      : current);
    rememberHistory();
  }, [onSearchStateChange, rememberHistory]);
  const historyChoices=recentItems.filter(item=>recentLibraryScopeKey(item)!==recentLibraryScopeKey(historyScope)).slice(0,5);
  const historySource=(item:RecentLibraryScope)=>item.dictionaryId || item.collectionId || item.labelId ? item.sourceName : copy.allSources;
  const historyDescription=(item:RecentLibraryScope)=>{
    const vocab=item.filters.vocabulary, text=localizedSection('vocabularySelection')[interfaceLanguage];
    const parts=item.filters.parts.map(part=>getUiMessages(interfaceLanguage).builder.parts[LIBRARY_PART_LABELS[part]]);
    const details=[languageDisplayName(interfaceLanguage,item.languageCode),historySource(item),...parts,
      item.filters.article, vocab?.materialKinds.length ? materialKindSummary(vocab.materialKinds,interfaceLanguage) : null,
      vocab?.mode==='frequency' ? `${vocab.profile==='spoken'?text.spokenShort:text.writtenShort} ${number(vocab.from)}–${number(vocab.to)}` : null,
      vocab && vocab.meanings!=='all' ? (vocab.meanings===1?text.firstMeaning:formatUiCount(interfaceLanguage,vocab.meanings,text,'firstMeanings')) : null,
      item.query && item.category!=='headwords'?getUiMessages(interfaceLanguage).librarySearch.labels[item.category]:null];
    return details.filter(Boolean).join(' · ');
  };
  const restoreHistory=(item:RecentLibraryScope)=>{
    setScopeAnchor(null);
    onSearchStateChange({...createDictionarySearchTabState(),query,languageCode:item.languageCode,dictionaryId:item.dictionaryId,
      applyListFilter:Boolean(item.collectionId),collectionId:item.collectionId,
      collectionOwnership:collectionOwnership(filterCollections.find(list => list.id === item.collectionId), item.collectionOwnership),
      labelId:item.labelId,labelName:item.labelName,entryFilters:item.filters,searchCategory:searchState.searchCategory});
    refreshSearch();
  };
  const resultCountLabel =
    query.trim() || useViewedListFilter || (materialEnabled)
      ? formatUiMessage(copy.pageScope, {
          count: formatUiCount(
            interfaceLanguage,
            !groupedSearchActive ? wordTotal : (groupTotal ?? groupResults.length),
            copy,
            !groupedSearchActive ? "entry" : "group",
          ),
          page: number(page),
          source: resultScopeLabel,
        })
      : null;
  const emptyHeading = unresolvedSource ? collectionSourceMessage(interfaceLanguage,selectedSourceRead.status) : useViewedListFilter
    ? copy.emptyCollection
    : query.trim() || (materialEnabled)
      ? copy.noWords
      : copy.emptyQuery;
  const emptyDescription = unresolvedSource ? '' : useViewedListFilter
    ? formatUiMessage(copy.emptyCollectionHint, { name: viewedListName })
    : query.trim() || (materialEnabled)
      ? formatUiMessage(copy.noResultsHint, { source: resultScopeLabel })
      : copy.emptyQueryHint;

  const [discoveryKey,setDiscoveryKey] = useState<string|null>(null);
  const category = searchState.searchCategory ?? "headwords";
  const discoveryScope = JSON.stringify([userId,searchLanguage,query,category,dictionaryId,categoryMaterial,searchState.entryFilters]);
  const assistantAccess = useAssistantAccess(userId, open && !premiumOfferOpen);
  const { allowed, allowances, refresh: refreshAllowances } = assistantAccess;
  const assistantAvailable = allowed === true;
  const assistantOfferAvailable = allowed === false && Boolean(onExplorePremium);
  const discoveryOpen = discoveryKey===discoveryScope;
  const [discoveryStart,setDiscoveryStart] = useState(false);
  const [chatContext,setChatContext] = useState<SearchChat|null>(null);
  const [transferredChat,setTransferredChat] = useState<{key:string;snapshot:AssistantSnapshot}|null>(null);
  const chatStorageKey = "2000nl.last-search-chat.v1." + userId;
  const searchOpener = useRef<HTMLElement | null>(null);
  const resumeScope = open ? JSON.stringify([discoveryScope, detailSelection?.entryId, personalEditing && personalDraft?.sessionKey]) : null;
  const searchShortcut = useAssistantShortcut(open && discoveryOpen, resumeScope, searchOpener,
    () => setDiscoveryKey(null), button => openDiscovery(false, button));
  const localDiscovery = discoveryOpen && !searchShortcut.shared;
  function openDiscovery(startSearch: boolean, opener?: HTMLElement) {
    const blocked = !assistantAvailable || (startSearch && allowances?.premium === false && allowances.aiRepliesRemaining === 0);
    const chat = !blocked || !startSearch
      ? openSearchChat(chatStorageKey, userId, { word: query.trim(), scope: resultScopeLabel, category, language: searchLanguage }, startSearch)
      : null;
    if (!chat || (blocked && !chat.turns.length && !chat.draft)) {
      setScopeAnchor(null);
      onExplorePremium?.(opener);
      return;
    }
    searchOpener.current = opener ?? null;
    setChatContext(chat);
    setDiscoveryStart(startSearch);
    setScopeAnchor(null);
    setDiscoveryKey(discoveryScope);
    if (!searchShortcut.shared) {
      setDraftClosed(true);
      updateSearchState({detailSelection:null,selectedHeadwordGroupId:null,mobileDetailOpen:true});
    }
  }
  useEffect(()=>{setDiscoveryKey(null);},[discoveryScope,open]);
  useEffect(() => {
    const drafts = searchState.editorDrafts;
    if (!open || !drafts?.length || !draftShelf.ready) return;
    const pending = drafts.filter(draft => !draft.importCollection || !draftShelf.savedImport(draft.sessionKey) ||
      draftShelf.drafts.some(existing => existing.sessionKey === draft.sessionKey && hasDraftChanges(existing)));
    if (!pending.length) {
      const first = drafts[0];
      setDraftClosed(true);
      editingRef.current = false;
      setAssistantOpen(false);
      setDiscoveryKey(null);
      updateSearchState({editorDrafts:undefined, selectedHeadwordGroupId:null, mobileDetailOpen:true,
        detailSelection:{entryId:draftShelf.savedImport(first.sessionKey)!, headword:first.word,
          contentLanguageCode:searchLanguage, openingFromNavigation:true}});
      return;
    }
    draftShelf.openMany(pending.map(({fields, ...header}) => ({
      ...header, initialSenses: [{key: header.sessionKey, definition: header.definition, fields}],
    })));
    setDraftClosed(false);
    setDraftsExpanded(true);
    setAssistantOpen(false);
    setDiscoveryKey(null);
    editingRef.current = true;
    updateSearchState({editorDrafts:undefined,detailSelection:null,selectedHeadwordGroupId:null,mobileDetailOpen:true});
  },[open,searchState.editorDrafts,draftShelf,searchLanguage,setDraftsExpanded,updateSearchState]);
  const recovery = searchRecoveryCopy(interfaceLanguage);
  const personalCopy = personalCardCopy(interfaceLanguage);
  const scoped = !!(dictionaryId || categoryMaterial);
  const filtersApplied = searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS;
  const filtered = Boolean(filtersApplied.parts.length || filtersApplied.article || vocabularySelectionActive(filtersApplied.vocabulary));
  const restricted = scoped || filtered;
  const broadenSearch = () => {
    onSearchStateChange({...createDictionarySearchTabState(),query,languageCode:searchLanguage,
      searchCategory:category,applyListFilter:false,entryFilters:{...EMPTY_LIBRARY_ENTRY_FILTERS,sort:filtersApplied.sort}});
    refreshSearch();
  };
  const emptyResult = <div className={workspace.searchRecovery}>
    <strong>{collectionFacet ? getUiMessages(interfaceLanguage).librarySearch.empty : restricted ? (useViewedListFilter ? recovery.collection : recovery.filters) : getUiMessages(interfaceLanguage).librarySearch.empty}</strong>
    {restricted && <p>{recovery.hint}</p>}
    <div>
      {collectionFacet ? <ActionButton variant="primary" onClick={clearCollectionFacet}>{collectionCopy.all}</ActionButton> : restricted && <ActionButton variant="primary" onClick={broadenSearch}><BookOpen size={15}/>{scoped ? recovery.all : recovery.clear}</ActionButton>}
      {(assistantAvailable || assistantOfferAvailable) && <ActionButton onClick={event=>openDiscovery(true,event.currentTarget)}><Sparkles size={15}/>{recovery.help}</ActionButton>}
    </div>
  </div>;
  const closeDiscovery = searchShortcut.close ?? (() => {setDiscoveryKey(null);updateSearchState({mobileDetailOpen:false});});
  const [assistantArticle, setAssistantArticle] = useState<AssistantArticleSelection | null>(null);
  const [editorSense,setEditorSense] = useState<import("./GlobalAssistantContext").AssistantDraftSense | null>(null);
  const draftSense = open && personalEditing && !discoveryOpen && !presentation?.organizerOpen &&
    (!mobile || mobileDetailOpen) ? editorSense ?? undefined : undefined;
  const showingMeaning = open && !discoveryOpen && !personalEditing &&
    !presentation?.organizerOpen && (!mobile || mobileDetailOpen);
  const selectedArticle = showingMeaning && assistantArticle?.userId === userId &&
    assistantArticle?.articleId === detailSelection?.entryId ? assistantArticle : null;
  const activeMeaning = selectedArticle?.meaning;
  useEffect(() => {
    if (!detailSelection?.editPersonal || !activeMeaning || activeMeaning.entryId !== detailSelection.entryId) return;
    updateSearchState({ detailSelection: { ...detailSelection, editPersonal: false } });
    if (activeMeaning.onEditPersonal) activeMeaning.onEditPersonal();
    else setEditLoadFailed(true);
  }, [activeMeaning, detailSelection, updateSearchState]);
  const pendingMeaning = Boolean(showingMeaning && detailSelection && !selectedArticle);
  const assistantContext = useMemo(() => open ? {
    query,
    scope: resultScopeLabel,
    searchCategory: category,
    pendingMeaning,
    libraryScope: {
      dictionaryIds: !categoryMaterial && dictionaryId ? [dictionaryId] : null,
      material: categoryMaterial,
      filters: searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS,
    },
    languageCode: searchLanguage,
    entryId: null,
    word: "",
    definition: "",
    translation: null,
    ordinal: null,
    ...activeMeaning,
    ...(draftSense ? {word:draftSense.word,definition:draftSense.definition,draftSense} : {}),
  } : null, [open, query, resultScopeLabel, category, categoryMaterial, dictionaryId,
    searchState.entryFilters, searchLanguage, activeMeaning, pendingMeaning,draftSense]);
  usePublishLibraryAssistantContext(assistantContext);
  const discoveryPanel = discoveryOpen && chatContext && <PersonalCardAssistant key={chatContext.id} senseKey={chatContext.id}
    userId={userId}
    word={chatContext.word} languageCode={chatContext.language} definition="" ordinal={1} interfaceLanguage={interfaceLanguage}
    allowances={allowances} onAllowancesChanged={refreshAllowances} onPremiumRequired={onExplorePremium}
    discovery={{chat:chatContext,storageKey:chatStorageKey,startSearch:discoveryStart,category:chatContext.category,scope:chatContext.scope,onClear:()=>{
      setDiscoveryStart(false);
      setChatContext(openSearchChat(chatStorageKey,userId,{word:"",scope:resultScopeLabel,category,language:searchLanguage},true));
    },onSelect:hit=>{
      setDiscoveryKey(null);
      updateSearchState({selectedHeadwordGroupId:null,detailSelection:{entryId:hit.entryId,headword:hit.word,contentLanguageCode:chatContext.language},mobileDetailOpen:true});
    },onDraft:snapshot=>{
      const sessionKey=crypto.randomUUID();
      setTransferredChat({key:sessionKey,snapshot});
      setDiscoveryKey(null);
      openDraft({sessionKey,word:"",definition:"",partOfSpeech:null});
    }}} onClose={closeDiscovery} onApply={()=>{}}/>;
  const presentationController = {
    collections: filterCollections,
    state: searchState,
    setState: onSearchStateChange,
    openFilters: () => setFiltersOpen(true),
    closeFilters: () => setFiltersOpen(false),
    filtersOpen,
    interfaceLanguage,
  };
  const filters = (
    filtersOpen && <AccountLibraryFilters collectionProgress={searchState.collectionProgress} collectionContains={searchState.collectionContains} category={categorySearchActive ? searchState.searchCategory ?? "headwords" : undefined} locale={interfaceLanguage} query={query} collection={viewedList} collections={filterCollections}
          value={{languageCode:searchLanguage,dictionaryId,applyListFilter,labelId:searchState.labelId,labelName:searchState.labelName,collectionId:applyListFilter ? viewedListId : null,...(searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS)}}
          onClose={()=>setFiltersOpen(false)} onApply={draft=>{
            updateSearchState({labelId:draft.labelId ?? null,labelName:draft.labelName ?? null,languageCode:draft.languageCode,dictionaryId:draft.dictionaryId,applyListFilter:Boolean(draft.applyListFilter),collectionId:draft.collectionId ?? null,
              ...(!draft.applyListFilter || draft.collectionId !== viewedListId || draft.languageCode !== searchLanguage
                ? {collectionProgress:undefined,collectionContains:undefined} : {}),
              collectionOwnership:draft.applyListFilter && draft.collectionId
                ? collectionOwnership(filterCollections.find(list => list.id === draft.collectionId), "owned") : null,
              entryFilters:{parts:[...draft.parts].sort(),article:draft.article,vocabulary:draft.vocabulary,sort:draft.sort},page:1,groupPageCursors:[null],groupHasMore:false,
              groupTotal:null,meaningTotal:null,groupResults:[],wordTotal:0,selectedHeadwordGroupId:null,detailSelection:null,mobileDetailOpen:false});
            refreshSearch();
            setFiltersOpen(false);
          }}/>
  );
  const visibleDrafts = bulkMode || (categorySearchActive && (searchState.searchCategory ?? "headwords")!=="headwords")
    ? [] : draftShelf.drafts.filter(draft => hasDraftChanges(draft) && (draft===personalDraft && personalEditing ||
      ((!dictionaryId || selectedDictionary?.kind==="user") && !useViewedListFilter &&
        draft.word.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))));
  const hasMatchingDraft = Boolean(searchTerm) && visibleDrafts.some(draft => draft.word.toLocaleLowerCase().includes(searchTerm));
  const pinnedIds = draftsExpanded ? visibleDrafts.flatMap(draft=>draft.anchorEntryId ? [draft.anchorEntryId] : []) : [];
  function openDraft(draft:PersonalCardDraft) {
    draftShelf.open(draft);
    setDraftClosed(false);
    setDraftsExpanded(true);
    setAssistantOpen(false);
    editingRef.current = true;
    updateSearchState({detailSelection:null,mobileDetailOpen:true,selectedHeadwordGroupId:null});
  }
  const selectionCopy = getInterfaceCatalog(interfaceLanguage).features.libraryWordSelection;
  const narrowCollection = filtered || Boolean(query.trim()) || collectionFacet;
  const sourceResolved = !unresolvedSource && (!applyListFilter || selectedSourceRead?.status === "ready" || viewedList?.id === viewedListId && !!viewedList);
  const resultsReady = open && sourceResolved && searchMaterialReady &&
    (categorySearchActive ? !categoryAwaitingAuthorization && categoryHasResults
      : hasCurrentResults && !isPartial && !searchLoading && !searchError && !browseReadDiscarded &&
        (groupedSearchActive ? (groupTotal ?? groupResults.length) > 0 && meaningTotal !== 0 : wordTotal > 0));
  const gameSelectionReady = resultsReady && canBulk;
  const quickSelection = useMemo(() => ({ ...bulkRequest, all: true, groups: [] }), [bulkRequest]);
  const wholeCollection = !narrowCollection && categoryMaterial?.kind === "collection" && viewedList?.id === categoryMaterial.id
    ? viewedList : null;
  const gameAction = searchLanguage === "nl" && sourceResolved && canBulk && (
    <SelectionGamesEntry key={bulkScopeKey} locale={interfaceLanguage}
      selection={bulkMode ? bulkRequest : quickSelection} label={selectionCopy.play}
      total={bulkTotal ?? null} ready={gameSelectionReady}/>
  );
  const hasTrainingActions = trainSelection && sourceResolved && (!bulkMode || canBulk);
  const emptySelection = bulkMode && (bulkAll ? (bulkTotal ?? 0) <= currentBulk.articleIds.size : !currentBulk.articleIds.size);
  const trainingDisabled = !resultsReady || (canBulk && !bulkTotal) || emptySelection;
  const selectDisabled = !bulkTotal || (categorySearchActive ? !categoryHasResults : !hasCurrentResults);
  // Restore a selection only while these very results remain authorized. Never
  // put account, filter or article identifiers into browser history.
  const forwardScope = useMemo(() => ({bulkScopeKey, groupResults, bulkTotal, resultsReady, canBulk}),
    [bulkScopeKey, groupResults, bulkTotal, resultsReady, canBulk]);
  const currentForwardScope = useRef(forwardScope);
  currentForwardScope.current = forwardScope;
  useBackLayer(open && bulkMode, resetBulkSelection, -2, () => {
    if (!resultsReady || !canBulk || forwardScope !== currentForwardScope.current) return;
    setBulkSelection(currentBulk);
    setBulkAll(bulkAll);
    setBulkMode(true);
    countButton.current?.focus({preventScroll:true});
  });
  const latestBulkScope = useRef(bulkScopeKey);
  latestBulkScope.current = bulkScopeKey;
  const marksChanged = () => {
    if (bulkScopeKey !== latestBulkScope.current) return;
    resetBulkSelection();
  };
  // Learning activity in other views can also move meanings into or out of a
  // progress filter. A previous cursor then no longer denotes the same page.
  useEffect(() => {
    if (!useViewedListFilter || !searchState.collectionProgress || searchState.collectionProgress === "all") return;
    const unsubscribe = onPlatformV2CardStateChanged((entryId, changed) => {
      if (!changed) return;
      updateSearchState({page:1,groupPageCursors:[null],groupHasMore:false,
        ...(!entryId && !mobileDetailOpen ? {selectedHeadwordGroupId:null,detailSelection:null} : {})});
      refreshSearch();
    });
    return () => { unsubscribe(); };
  },[useViewedListFilter, searchState.collectionProgress, mobileDetailOpen, updateSearchState, refreshSearch]);
  function setupTraining(start = false) {
    closeCount();
    if (!trainSelection || trainingDisabled) return;
    const selection = librarySelectionToTraining({
      ...(bulkMode && bulkRequest.groups.length ? {articles:{all:bulkAll,groups:bulkRequest.groups}} : {}),
      languageCode: searchLanguage, filters: filtersApplied,
      dictionaryId: categoryMaterial ? null : dictionaryId, labelId: searchState.labelId, labelName: searchState.labelName,
      collection: categoryMaterial?.kind === "collection" ? {id:categoryMaterial.id,type:categoryMaterial.collectionType,
        ...(categoryMaterial.progress && {progress:categoryMaterial.progress}),
        ...(categoryMaterial.contains && {contains:categoryMaterial.contains})} : undefined,
      query, category: categorySearchActive ? searchState.searchCategory ?? "headwords" : undefined,
    });
    const title = [resultScopeLabel, query.trim(), bulkMode ? bulkCountLabel : null].filter(Boolean).join(" · ").slice(0, 160);
    trainSelection(start ? { ...selection, start: {title} } : selection);
  }
  const results = (
    <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${workspace.listPane}`}>
      <div
        className={
          `${workspace.toolbar} space-y-3`
        }
      >
        <div className={materialEnabled || collectionAction ? workspace.searchRow : undefined}>
        <SearchField>
          <input
            ref={queryRef}
            autoComplete="off"
            name="library-query"
            readOnly={onboardingQueryLocked}
            value={query}
            onChange={(event) => {
              updateSearchState({
                query: event.target.value,
                page: 1,
                groupPageCursors: [null],
                groupHasMore: false,
              });
            }}
            aria-label={copy.search}
            placeholder={copy.searchPlaceholder}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                updateSearchState({
                  query: "",
                  page: 1,
                  groupPageCursors: [null],
                  groupHasMore: false,
                });
              }}
              disabled={onboardingQueryLocked} className={workspace.clearSearch}
            >
              <span className="sr-only">{copy.clearSearch}</span>x
            </button>
          ) : null}
        </SearchField>
        {(!categorySearchActive||(searchState.searchCategory??"headwords")==="headwords")&&<LibrarySortControl language={interfaceLanguage} value={searchState.entryFilters?.sort??"alphabetical"} onChange={sort=>{updateSearchState({entryFilters:{...(searchState.entryFilters??EMPTY_LIBRARY_ENTRY_FILTERS),sort},page:1,groupPageCursors:[null],groupHasMore:false});refreshSearch();}}/>}
        {!onTrainSelection && wholeCollection && !unresolvedSource && collectionAction}
        {presentation?.renderSearchActions?.(interfaceLanguage)}
        </div>


        <div className={workspace.scopeRow}>
          <div className={workspace.scopeSummary}>
            <button type="button" className={`${workspace.scope} ${workspace.countTrigger} ${workspace.scopeButton}`} title={materialEnabled ? copy.filters : copy.scopeActions} aria-haspopup="menu" aria-expanded={Boolean(scopeAnchor)} onClick={event => setScopeAnchor(scopeAnchor ? null : event.currentTarget)}>
              {languageDisplayName(interfaceLanguage, searchLanguage)} ·{" "}
              {searchState.labelId ? <Folder size={14} aria-hidden="true" className="inline align-text-bottom"/> : useViewedListFilter ? <FileText size={14} aria-hidden="true" className="inline align-text-bottom"/> : null}{" "}{resultScopeLabel}{facetLabel && <> · <bdi>{facetLabel}</bdi></>}
              {searchState.entryFilters?.parts.map(part=>
                <React.Fragment key={part}> · {getUiMessages(interfaceLanguage).builder.parts[LIBRARY_PART_LABELS[part]]}
                  {part === "noun" && searchState.entryFilters?.article ? ` (${searchState.entryFilters.article})` : ""}
                </React.Fragment>)}
            </button>

          </div>
          {scopeAnchor && <ActionMenu anchor={scopeAnchor} title={materialEnabled ? copy.filters : copy.scopeActions} language={interfaceLanguage} onClose={() => setScopeAnchor(null)} items={[
            ...(materialEnabled ? [{id:"filters",label:copy.filters,icon:<SlidersHorizontal size={14}/>,disabled:!searchMaterialReady,onSelect:()=>{setScopeAnchor(null);setFiltersOpen(true);}}] : []),
            ...(collectionFacet ? [{id:"all-collection",label:collectionCopy.all,icon:<BookOpen size={14}/>,onSelect:()=>{setScopeAnchor(null);clearCollectionFacet();}}] : []),
            {id:"reset",label:copy.resetFilters,icon:<RotateCcw size={14}/>,onSelect:()=>{setScopeAnchor(null);updateSearchState({labelId:null,labelName:null,dictionaryId:null,applyListFilter:false,collectionId:null,collectionProgress:undefined,collectionContains:undefined,collectionOwnership:null,entryFilters:{...EMPTY_LIBRARY_ENTRY_FILTERS,sort:searchState.entryFilters?.sort},page:1,groupPageCursors:[null],groupHasMore:false,groupTotal:null,meaningTotal:null,groupResults:[],wordTotal:0,selectedHeadwordGroupId:null,detailSelection:null,mobileDetailOpen:false});refreshSearch();}},
            ...historyChoices.map((item,index)=>({id:`recent-${index}`,label:item.query || historySource(item),description:historyDescription(item),icon:<History size={14}/>,onSelect:()=>restoreHistory(item)})),
            ...((assistantAvailable || assistantOfferAvailable) ? [{id:"ai-chat",label:recovery.chat,icon:<Sparkles size={14}/>,onSelect:()=>openDiscovery(false,scopeAnchor)}] : []),
          ]}/>}
          {!unresolvedSource && categorySearchActive && (!categoryAwaitingAuthorization && (trainSelection || canBulk) ? <button ref={countButton} type="button" className={`${workspace.scope} ${workspace.countTrigger}`} aria-label={bulkCountLabel || categoryCountText || copy.entries} aria-haspopup="menu" aria-expanded={Boolean(countAnchor)} onClick={event=>{setBulkNotice(null);setCountAnchor(countAnchor ? null : event.currentTarget);}}><span ref={setCategoryCountHost} className={`${workspace.categoryCountContent} ${bulkCountLabel ? 'sr-only' : ''}`}/>{bulkCountLabel}<ChevronDown size={14} className="inline" aria-hidden="true"/></button> : <span ref={setCategoryCountHost} className={workspace.scope}/>)}

          {!unresolvedSource && !categorySearchActive && hasCurrentResults && (!groupedSearchActive || groupTotal != null) && <button ref={countButton} type="button" className={`${workspace.scope} ${workspace.countTrigger}`} aria-haspopup="menu" aria-expanded={Boolean(countAnchor)} onClick={event => {setBulkNotice(null);setCountAnchor(countAnchor ? null : event.currentTarget);}}>{bulkCountLabel ?? formatUiCount(interfaceLanguage, !groupedSearchActive ? wordTotal : (groupTotal ?? groupResults.length), getUiMessages(interfaceLanguage).librarySearch, "articleCount")}<ChevronDown size={14} className="inline" aria-hidden="true"/></button>}
          {!unresolvedSource && countAnchor && <ActionMenu anchor={countAnchor} title={categorySearchActive ? categoryCountText : formatLibraryCounts(interfaceLanguage,!groupedSearchActive ? wordTotal : (groupTotal ?? groupResults.length),groupedSearchActive ? meaningTotal : undefined)} language={interfaceLanguage} notice={categorySearchActive ? categoryCountText : formatLibraryCounts(interfaceLanguage,!groupedSearchActive ? wordTotal : (groupTotal ?? groupResults.length),groupedSearchActive ? meaningTotal : undefined)} onClose={closeCount} items={[
            ...(hasTrainingActions ? [{id:"train",label:selectionCopy.setup,disabled:trainingDisabled,icon:<Play size={14}/>,onSelect:() => setupTraining()}] : []),
            ...(canBulk && !bulkMode ? [{id:"select",label:bulkCopy.select,disabled:selectDisabled,icon:<Check size={15}/>,onSelect:()=>{closeCount();setBulkMode(true);}}] : []),
            ...(canBulk && !bulkMode ? [{id:"all",label:formatUiMessage(bulkCopy.selectAll,{count:number(bulkTotal ?? 0)}),description:(bulkTotal ?? 0)>2500?bulkCopy.limit:undefined,icon:<Layers size={15}/>,disabled:selectDisabled || !bulkTotal || bulkTotal>2500,onSelect:()=>{closeCount();setBulkMode(true);setBulkAll(true);setBulkSelection(emptyBulkArticleSelection(userId,bulkScopeKey));}}] : []),
            ...(canBulk && bulkMode ? [
              ...([{id:"page",label:pageSelected?bulkCopy.clearPage:bulkCopy.selectPage,description:currentBulk.articleIds.size>=200?bulkCopy.manualLimit:undefined,icon:<ListChecks size={15}/>,disabled:!pageIds.length || ((bulkAll ? pageSelected : !pageSelected) && new Set([...currentBulk.articleIds,...pageIds]).size>200),onSelect:()=>{closeCount();setSelected(pageIds,!pageSelected);}}]),
              {id:"all",label:formatUiMessage(bulkCopy.selectAll,{count:number(bulkTotal ?? 0)}),description:(bulkTotal ?? 0)>2500?bulkCopy.limit:undefined,icon:<Layers size={15}/>,disabled:selectDisabled || (bulkAll && !currentBulk.articleIds.size) || !bulkTotal || bulkTotal>2500,onSelect:()=>{closeCount();setBulkAll(true);setBulkSelection(emptyBulkArticleSelection(userId,bulkScopeKey));}},
              {id:"add",label:bulkCopy.add,icon:<FolderPlus size={15}/>,disabled:emptySelection,onSelect:()=>{closeCount();setBulkDialogScope(bulkScopeKey);}},
              {id:"mark",label:getUiMessages(interfaceLanguage).cardActions.known,icon:<CircleCheck size={15}/>,disabled:trainingDisabled,onSelect:()=>{closeCount();setKnownDialog({scope:bulkScopeKey,action:"mark"});}},
              {id:"remove",label:getUiMessages(interfaceLanguage).wordsKnown.remove,icon:<CircleMinus size={15}/>,disabled:trainingDisabled,onSelect:()=>{closeCount();setKnownDialog({scope:bulkScopeKey,action:"remove"});}},
              {id:"cancel",label:bulkCopy.cancel,icon:<X size={15}/>,onSelect:()=>{closeCount();resetBulkSelection();}},
            ] : []),
          ]}/> }
          <span className="sr-only" role="status" aria-live="polite">{bulkCountLabel}</span>
        </div>
        <LibraryGamesBar action={gameAction}
          train={hasTrainingActions && searchLanguage === language ? {
            label: selectionCopy.train, onClick: () => setupTraining(true), disabled: trainingDisabled,
          } : undefined}>
          <button type="button" className={workspace.personalAdd} onClick={() => {
            openDraft({ sessionKey:crypto.randomUUID(), word:query.trim(), definition:"", partOfSpeech:null });
          }}>
            <Plus size={16} aria-hidden="true"/>{personalCopy.addWord}
          </button>
          {sourceResolved && canBulk && !bulkMode && <button type="button" className={workspace.personalAdd}
            disabled={selectDisabled} onClick={() => {
              setBulkNotice(null);
              setBulkMode(true);
              countButton.current?.focus({preventScroll:true});
            }}>
            <ListChecks size={16} aria-hidden="true"/>{getUiMessages(interfaceLanguage).settings.select}
          </button>}
        </LibraryGamesBar>
        {!unresolvedSource && bulkDialogScope===bulkScopeKey && (bulkAll || currentBulk.articleIds.size>0) && <WordsBulkDialog key={bulkScopeKey} userId={userId} language={interfaceLanguage} lists={userLists} selection={bulkRequest} onListsUpdated={()=>{void reloadLists();notifyListsUpdated();}} onClose={()=>setBulkDialogScope(null)} onDone={count=>{setBulkDialogScope(null);setBulkMode(false);setBulkAll(false);setBulkSelection(emptyBulkArticleSelection(userId,bulkScopeKey));setBulkNotice(formatUiMessage(bulkCopy.success,{count:number(count)}));void reloadLists();notifyListsUpdated();}}/>}
        {categorySearchActive && <div ref={setCategoryTabsHost}/> }

        {useViewedListFilter&&selectedSourceRead&&<SelectedCollectionSourceStatus read={selectedSourceRead} locale={interfaceLanguage}/>}

        {((useViewedListFilter && (viewedList?.unavailable_source_count ?? 0) > 0) || (hasCurrentResults && (searchState.unavailableEntryCount ?? 0) > 0)) ? (
          <p
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100"
            role="status"
          >
            {copy.unavailableCollectionSource}
          </p>
        ) : null}

        {keepDictionaryScope && materialReady && !searchMaterialReady &&
          <p role="status">{getInterfaceCatalog(interfaceLanguage).features.personalAssistant.dictionaryUnavailable}</p>}
        {material && material.status !== "ready" && (
          <p role={material.status === "error" ? "alert" : "status"}>
            {material.status === "error"
              ? materialCopy.catalogError
              : <DelayedReadNotice><ReadPlaceholder label={materialCopy.loading} inline/></DelayedReadNotice>}
            {material.status === "error" && (
              <button type="button" onClick={material.reload}>
                {materialCopy.retry}
              </button>
            )}
          </p>
        )}
        {!(materialEnabled) && (<>
        <div
          className={
            workspace.scopeControls
          }
        >
          <div
            className={
              workspace.caption
            }
          >
            {copy.searchScope}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <ChoiceSelect label={copy.learningLanguage} value={searchLanguage} locale={interfaceLanguage}
              disabled={useViewedListFilter || (Boolean(material) && !materialReady)}
              options={(scopeLanguages.length?scopeLanguages:material?[]:[{code:searchLanguage,label:languageLabel(searchLanguage)}]).map(option=>({id:option.code,label:option.label}))}
              onChange={value=>updateSearchState({languageCode:value,dictionaryId:null,page:1,groupPageCursors:[null],groupHasMore:false})}/>
            <ChoiceSelect label={copy.dictionarySource} value={dictionaryId??"all"} locale={interfaceLanguage}
              disabled={useViewedListFilter || (Boolean(material) && !materialReady)}
              options={[{id:"all",label:copy.allSources},...scopeDictionaries.map(source=>({id:source.id,label:source.name}))]}
              onChange={value=>updateSearchState({dictionaryId:value==="all"?null:value,page:1,groupPageCursors:[null],groupHasMore:false})}/>
          </div>
        </div>
        </>)}

      </div>

      <div
        ref={resultsRegion}
        tabIndex={-1}
        className={
          workspace.results
        }
      >
        {visibleDrafts.length>0 && <>
          <button type="button" aria-expanded={draftsExpanded} className={workspace.personalAdd} onClick={()=>setDraftsExpanded(value=>!value)}>
            {draftsExpanded ? <ChevronDown size={15}/> : <ChevronRight size={15} className="rtl:-scale-x-100"/>}
            {personalCopy.drafts} ({number(visibleDrafts.length)})
          </button>
          {draftsExpanded && <LibraryResultList language={interfaceLanguage} appearance="plain" showSource>
            {visibleDrafts.map(draft=>(
            <LibraryResultRow key={draft.sessionKey} buttonRef={button => {
              if (button) draftRowButtons.current.set(draft.sessionKey, button);
              else draftRowButtons.current.delete(draft.sessionKey);
            }} headword={draft.word || personalCopy.word}
              source={personalCopy.source}
              article={draft.article}
              core={personalCopy.draft}
              categoryLabel={draft.kind === "expression" ? personalCopy.expression : undefined}
              parts={draft.partOfSpeech ? [draft.partOfSpeech] : []}
              meaningCount={draft.initialSenses?.length ?? 1}
              contentLanguage={searchLanguage} language={interfaceLanguage}
              selected={personalEditing && draft===personalDraft}
              onSelect={()=>openDraft(draft)}/>
            ))}
          </LibraryResultList>}
        </>}
        {unresolvedSource ? null : categorySearchActive ? <LibraryCategoryResults emptyResult={emptyResult} hasMatchingDraft={hasMatchingDraft} pinnedEntryIds={pinnedIds} onWordResults={applyCategoryWordResults} onWordCount={setCategoryBulkCount} onHasResults={setCategoryHasResults} onAuthorizationReset={resetCategoryAccess} onSearchComplete={completeCategorySearch}
          bulkSelected={bulkMode ? (bulkAll ? new Set(pageIds.filter(id=>!currentBulk.articleIds.has(id))) : currentBulk.articleIds) : undefined} bulkAll={bulkAll} bulkExcludedCount={currentBulk.articleIds.size} onBulkSelect={bulkMode ? (id,selected)=>{if(bulkAll && !selected && currentBulk.articleIds.size>=200)return;setSelected([id],selected);} : undefined} appearance={categoryAppearance} userId={userId} onSelectGroup={openGroupDetail} tabsHost={categoryTabsHost} countHost={categoryCountHost}
          interfaceLanguage={interfaceLanguage} query={query} languageCode={searchLanguage} dictionaryId={dictionaryId}
          filters={searchState.entryFilters ?? EMPTY_LIBRARY_ENTRY_FILTERS} material={categoryMaterial}
          materialRevision={material?.revision} refreshRevision={categoryRevision} entryRevision={entryRevision} enabled={searchEnabled && searchMaterialReady && !unresolvedSource}
          category={searchState.searchCategory ?? "headwords"} onCategoryChange={searchCategory => updateSearchState({searchCategory})}
          selectedResultKey={detailSelection?.searchResultKey} selectedId={detailSelection?.entryId} onSelect={item => updateSearchState({ selectedHeadwordGroupId:null, detailSelection:{searchResultKey:item.resultKey,entryId:item.entry.id,headword:item.entry.headword,contentLanguageCode:item.entry.languageCode ?? searchLanguage},mobileDetailOpen:true })}/> : <>
        {searchError ? (
          <div
            role="alert"
            className={workspace.error}
          >
            <p>{searchError}</p>
            <button
              type="button"
              className={workspace.button}
              onClick={() => void runSearch(true)}
            >
              {copy.retry}
            </button>
          </div>
        ) : null}
        {unresolvedSource ? null : searchError && !hasCurrentResults ? null : searchLoading ? (
          <DelayedReadNotice><div className="space-y-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div
                key={index}
                className={workspace.skeleton}
              />
            ))}
          </div></DelayedReadNotice>
        ) : groupedSearchActive && groupResults.length ? (
          <LibraryHeadwordGroupResultsList appearance={categoryAppearance} userId={open && materialEnabled && hasCurrentResults ? userId : undefined} languageCode={searchLanguage}
            results={groupResults} pinnedEntryIds={pinnedIds}
            interfaceLanguage={interfaceLanguage}
            selectedHeadwordGroupId={selectedHeadwordGroupId}
            bulkSelected={bulkMode ? (bulkAll ? new Set(pageIds.filter(id=>!currentBulk.articleIds.has(id))) : currentBulk.articleIds) : undefined}
            bulkAll={bulkAll}
            bulkExcludedCount={currentBulk.articleIds.size}
            onBulkSelect={bulkMode ? (id,selected)=>{if(bulkAll && !selected && currentBulk.articleIds.size>=200)return;setSelected([id],selected);} : undefined}
            onSelect={openGroupDetail}
          />
        ) : wordResults.length ? (
          <LibraryResultList appearance={categoryAppearance} language={interfaceLanguage} listing="preview" entrySelection hasDetail={Boolean(detailSelection)}
            showSource={new Set(wordResults.map(entry => entry.dictionary_id)).size > 1}>
            {wordResults.filter(entry=>!pinnedIds.includes(entry.id)).map(entry => <LibraryResultRow
              key={entry.id}
              headword={entry.headword}
              article={searchResultArticle(entry.language_code ?? searchLanguage, entry.gender)}
              parts={entry.part_of_speech ? [entry.part_of_speech] : []}
              source={entry.dictionary_name ?? copy.dictionaryEntry}
              core={entry.is_nt2_2000 ? "2K" : null}
              meaningCount={1}
              contentLanguage={entry.language_code ?? searchLanguage}
              language={interfaceLanguage}
              selected={detailSelection?.entryId === entry.id}
              preview={firstDefinition(entry, copy.noDefinition)}
              onSelect={() => void openEntryDetail(entry)}
            />)}
          </LibraryResultList>
        ) : hasMatchingDraft ? null : query.trim() || collectionFacet ? emptyResult : (
          <div className={workspace.empty}>
            <div className={workspace.emptyTitle}>
              {emptyHeading}
            </div>
            <div className={workspace.notice}>
              {emptyDescription}
            </div>
            {hasResettableLookupState ? (
              <button
                type="button"
                onClick={resetLookup}
                className={workspace.button}
              >
                {copy.clearSearch}
              </button>
            ) : null}
          </div>
        )}
        </>}
      </div>

      <WordsKnownFlow key={userId} userId={userId} language={interfaceLanguage} selection={bulkRequest}
        action={open && sourceResolved && bulkMode && knownDialog?.scope === bulkScopeKey && !emptySelection ? knownDialog.action : null}
        source={[resultScopeLabel,facetLabel,query.trim()].filter(Boolean).join(" · ")}
        onClose={() => setKnownDialog(null)} onChanged={marksChanged}
        onInvalidated={() => {
          if (bulkScopeKey !== latestBulkScope.current) return;
          invalidateFreshness();
          resetCategoryAccess();
          updateSearchState({page:1,groupPageCursors:[null],groupHasMore:false,groupTotal:null,meaningTotal:null});
          void reloadLists();
          notifyListsUpdated();
          refreshSearch();
        }}/>
      {!unresolvedSource && !categorySearchActive && hasCurrentResults && <div
        data-testid={
          groupedSearchActive ? "library-group-pagination" : undefined
        }
        className={
          workspace.pagination
        }
      >
        {<span dir="ltr" className={workspace.pageIndicator}>{number(page)} / {number(Math.max(1,Math.ceil((!groupedSearchActive ? wordTotal : (groupTotal ?? 0))/pageSize)))}</span>}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onSearchStateChange((current) => ({
                ...current,
                page: Math.max(1, current.page - 1),
              }))
            }
            aria-label={copy.previous}
            disabled={page === 1}
            className={
              workspace.button
            }
          >
            {<ChevronLeft size={18} aria-hidden="true" className="rtl:-scale-x-100"/>}
          </button>
          <button
            type="button"
            onClick={() =>
              onSearchStateChange((current) => ({
                ...current,
                page: current.page + 1,
              }))
            }
            aria-label={copy.next}
            disabled={
              groupedSearchActive ? !groupHasMore : page * pageSize >= wordTotal
            }
            className={
              workspace.button
            }
          >
            {<ChevronRight size={18} aria-hidden="true" className="rtl:-scale-x-100"/>}
          </button>
        </div>
      </div>}
    </div>
  );

  const handleOpenCopied = (copy: {entryId:string;dictionaryId:string;headword:string;contentLanguageCode:string}) => {
    if (!scopeDictionaries.some(source => source.id === copy.dictionaryId)) material?.reload();
    invalidateFreshness();
    updateSearchState({searchCategory:"headwords",query:copy.headword,languageCode:copy.contentLanguageCode,dictionaryId:copy.dictionaryId,
      applyListFilter:false,collectionId:null,collectionProgress:undefined,collectionContains:undefined,labelId:null,labelName:null,entryFilters:EMPTY_LIBRARY_ENTRY_FILTERS,
      detailSelection:{entryId:copy.entryId,headword:copy.headword,contentLanguageCode:copy.contentLanguageCode},
      selectedHeadwordGroupId:null,mobileDetailOpen:true,groupResults:[],wordResults:[],groupTotal:null,meaningTotal:null,wordTotal:0,
      page:1,groupPageCursors:[null],groupHasMore:false});
    copyToOpen.current = {entryId:copy.entryId,dictionaryId:copy.dictionaryId,userId};
    refreshSearch();
  };

  const handleArchived = () => {
    refreshAllowances();
    closeAfterArchive.current = true;
    material?.reload();
    updateSearchState({ detailSelection: null, selectedHeadwordGroupId: null, mobileDetailOpen: false,
      groupResults:[],wordResults:[],groupTotal:null,meaningTotal:null,wordTotal:0,page:1,groupPageCursors:[null],groupHasMore:false });
    invalidateFreshness();
    refreshSearch();
    void reloadLists().catch(() => undefined);
    notifyListsUpdated();
    setArchiveStatus(true);
  };

  function refreshAfterPersonalSave() {
    if (categorySearchActive) {
      invalidateFreshness();
      setEntryRevision(value => value + 1);
    } else {
      void runSearch(true);
    }
  }

  function closePersonalDraft() {
    setDraftClosed(true);
    setAssistantOpen(false);
    updateSearchState({mobileDetailOpen:false});
  }

  const draftEditor = personalEditing && personalDraft && (
    <PersonalDictionaryEntryDraft active={open} onDraftSense={setEditorSense} userId={userId} mobile={mobile} assistantAvailable={assistantAvailable}
      onExplorePremium={allowed !== null ? onExplorePremium : undefined}
      allowances={allowances} onAllowancesChanged={refreshAllowances}
      key={personalDraft.sessionKey ?? "new"}
      questionDrafts={draftShelf.questionDrafts}
      baseline={personalDraft.baseline} recovery={personalDraft.recovery} initialPending={personalDraft.pending}
      onSaveState={(state) => draftShelf.checkpoint(personalDraft.sessionKey,state)}
      anchorEntryId={personalDraft.anchorEntryId} focusedEntryId={personalDraft.focusedEntryId} initialSenses={personalDraft.initialSenses} initialPart={personalDraft.partOfSpeech} initialArticle={personalDraft.article} initialKind={personalDraft.kind}
      initiallyDirty={personalDraft.dirty} initialHeaderDirty={personalDraft.headerDirty}
      onDraftChange={(initialSenses,partOfSpeech,headerDirty,header) => draftShelf.update(personalDraft.sessionKey,{...header,initialSenses,partOfSpeech,dirty:true,headerDirty})}
      importedSenseKey={personalDraft.sessionKey} importCollection={personalDraft.importCollection}
      initialImportConflict={personalDraft.importConflict}
      onImportConflict={importConflict => draftShelf.update(personalDraft.sessionKey, {importConflict})}
      onImportSaved={(entryId, importedCollection) => {
        draftShelf.update(personalDraft.sessionKey, {importedCollection});
        draftShelf.markImportSaved(personalDraft.sessionKey, entryId);
        void reloadLists().catch(() => undefined);
        notifyListsUpdated();
      }}
      onPartialSave={(entry,initialSenses) => {
        draftShelf.update(personalDraft.sessionKey,{anchorEntryId:personalDraft.anchorEntryId ?? entry.id,initialSenses,headerDirty:false});
        refreshAfterPersonalSave();
      }}
      initialConversation={transferredChat && transferredChat.key===personalDraft.sessionKey ? transferredChat.snapshot : undefined}
      assistantHost={mobile ? null : assistantHost} onAssistantOpenChange={setAssistantOpen} translationLanguage={searchTranslation}
      word={personalDraft.word} definition={personalDraft.definition} languageCode={searchLanguage} interfaceLanguage={interfaceLanguage}
      onChange={patch => draftShelf.update(personalDraft.sessionKey,patch)}
      onClose={closePersonalDraft}
      onDeleteDraft={personalDraft.anchorEntryId ? undefined : () => {
        draftShelf.remove(personalDraft.sessionKey);
        closePersonalDraft();
      }}
      onRead={entryId => {
        editingRef.current=false;
        setDraftClosed(true);
        setAssistantOpen(false);
        if (!hasPersonalChanges) draftShelf.remove(personalDraft.sessionKey);
        updateSearchState({detailSelection:{entryId,headword:personalDraft.word,contentLanguageCode:searchLanguage},mobileDetailOpen:true,selectedHeadwordGroupId:null});
      }}
      onSaved={entry => {
        const stillEditing = visibleDraftKey.current === personalDraft.sessionKey;
        if (stillEditing) editingRef.current=false;
        draftShelf.remove(personalDraft.sessionKey);
        refreshAfterPersonalSave();
        if (!stillEditing) return;
        const originalSense = personalDraft.initialSenses?.find(sense => sense.key === personalDraft.sessionKey);
        const saved = entry.senseKey === personalDraft.sessionKey ? {id:entry.id,definition:entry.definition}
          : originalSense?.entryId ? {id:originalSense.entryId,definition:originalSense.definition} : null;
        const target = personalDraft.collectionTarget;
        const hit = target && saved ? {entryId:saved.id, word:entry.word, definition:saved.definition, dictionary:"", dictionaryId:""} : null;
        const addition = hit && target ? {operationId:crypto.randomUUID(),preview:{...target,
          rows:[{term:entry.word,status:"found" as const,candidates:[hit]}]}} : undefined;
        updateSearchState({detailSelection:{entryId:hit?.entryId ?? entry.id,headword:entry.word,contentLanguageCode:searchLanguage,addition,importBatchId:personalDraft.importCollection?.importId,importedCollection:entry.importCollection ?? personalDraft.importedCollection},mobileDetailOpen:true,selectedHeadwordGroupId:null});
      }}/>
  );
  const addition = detailSelection?.addition;
  function updateAddition(patch:Partial<NonNullable<typeof addition>>) {
    onSearchStateChange(current => {
      const detail = current.detailSelection;
      if (!detail?.addition || detail.addition.operationId !== addition?.operationId) return current;
      return {...current,detailSelection:{...detail,addition:{...detail.addition,...patch}}};
    });
  }
  function openSavedCollection(collection: {id:string}) {
    onSearchStateChange({...createDictionarySearchTabState(),languageCode:searchLanguage,applyListFilter:true,
      collectionId:collection.id,collectionOwnership:"owned"});
    void reloadLists().catch(() => undefined);
  }
  const importedCollection = detailSelection?.importedCollection;
  const receiptContent = importedCollection ? <div className="space-y-3 p-4">
    <p role="status">{detailSelection.headword} · {personalCopy.saved}</p>
    {importedCollection.labelNames?.length > 0 && <p>
      {getInterfaceCatalog(interfaceLanguage).features.libraryOrganization.labels} · {importedCollection.labelNames.join(" · ")}
    </p>}
    <AssistantDestinationCard icon={Folder} title={importedCollection.name}
      action={getInterfaceCatalog(interfaceLanguage).senseCard.collections.open}
      onClick={() => openSavedCollection(importedCollection)} />
  </div> : addition && <div className="max-h-full overflow-auto p-4">
    <CollectionAddition key={addition.operationId} userId={userId} locale={interfaceLanguage} language={searchLanguage}
      {...addition} onSubmit={submitted => updateAddition({submitted})} onSaved={receipt => updateAddition({receipt})}
      onOpen={openSavedCollection} />
  </div>;
  function closeSavedMeaning() {
    const batch = detailSelection?.importBatchId;
    const next = (batch && visibleDrafts.find(draft => draft.importCollection?.importId === batch)) || visibleDrafts[0];
    returnFromReceipt.current = {key: next?.sessionKey};
    if (next) setDraftsExpanded(true);
    updateSearchState({mobileDetailOpen:false, detailSelection:null, selectedHeadwordGroupId:null});
  }
  useBackLayer(open && !localDiscovery && !presentation?.organizerOpen &&
    Boolean(receiptContent) && (!mobile || mobileDetailOpen), closeSavedMeaning, -1);
  const savedMeaningAddition = receiptContent && <div ref={receiptFocus} tabIndex={-1}
    className="max-h-full overflow-auto" onKeyDown={event => {
      if (event.key === "Escape") { event.stopPropagation(); closeSavedMeaning(); }
    }}>
    <div className="flex justify-end px-3 pt-2" data-card-header-close="">
      <SenseCardHeaderAction label={personalCopy.close} onClick={closeSavedMeaning}><X size={18}/></SenseCardHeaderAction>
    </div>
    {receiptContent}
  </div>;
  const detail = (
    <aside className={workspace.detail}>
          {localDiscovery ? (mobile ? null : discoveryPanel) : personalEditing ? (mobile ? null : draftEditor)
          : savedMeaningAddition ? (mobile ? null : savedMeaningAddition) : detailSelection ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="flex min-h-0 flex-1 flex-col">
                <WordDetailsCloseProvider onClose={() => updateSearchState({detailSelection:null,selectedHeadwordGroupId:null,mobileDetailOpen:false})} interfaceLanguage={interfaceLanguage}>
                <LibraryWordDetail
                  key={detailSelection.searchQuery}
                  entryId={detailSelection.entryId}
                  initialGroup={selectedGroupResult?.group}
                  headword={detailSelection.headword}
                  contentLanguageCode={detailSelection.contentLanguageCode}
                  translationTargetLanguageCode={translationLang}
                  interfaceLanguage={interfaceLanguage}
                  userId={userId}
                  userLists={userLists}
                  currentCollection={useViewedListFilter ? viewedList ?? undefined : undefined}
                  dictionaryIdInSummary={dictionaryId}
                  onEditPersonal={editPersonal}
                  onArchived={handleArchived}
                  onOpenCopied={handleOpenCopied}
                  onListsUpdated={async () => {
                    if (useViewedListFilter || searchState.labelId) invalidateFreshness();
                    await reloadLists();
                    if (useViewedListFilter || searchState.labelId) void runSearch(true);
                    notifyListsUpdated();
                  }}
                  onOpenListMembership={onOpenListMembership}
                  onTrainWord={onTrainWord}
                  viewport="desktop"
                />
                </WordDetailsCloseProvider>
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-slate-500 dark:text-slate-400">
              {copy.selectWord}
            </div>
          )}
        </aside>
  );
  const defaultColumns = (
      <div className={workspace.columns} data-assistant={assistantOpen && personalEditing && !mobile}
        data-detail-open={localDiscovery || detailSelection || personalDraft ? "true" : "false"}>
        {results}
        {detail}
        <div ref={setAssistantHost} className={workspace.assistantHost}/>
      </div>
  );

  return (
    <LibraryAssistantMeaning.Provider value={setAssistantArticle}>
    <div
      className={
        `${theme.theme} ${workspace.shell}`
      }
      data-colour-mode={"app"}
    >
      {editLoadFailed && <p role="alert">{getUiMessages(interfaceLanguage).librarySearch.error}</p>}
      {archiveStatus ? <p role="status" className="px-4 py-2 text-sm text-[var(--practice-text-muted)]">{authorEntryArchiveCopy(interfaceLanguage).success}</p> : null}
      {presentation?.renderColumns?.({controller: presentationController, results, detail, defaultColumns, filters}) ?? <>{defaultColumns}{filters}</>}

      {searchShortcut.render(discoveryPanel)}
      <div className={workspace.mobileDetail}>
        <WordDetailDrawer
          backEnabled={open && mobile}
          onForward={detailSelection && !personalEditing && !savedMeaningAddition && !localDiscovery ? () => {
            onSearchStateChange(current => current.detailSelection === detailSelection
              ? {...current, mobileDetailOpen:true} : current);
          } : undefined}
          selection={localDiscovery || savedMeaningAddition ? null : detailSelection}
          draft={mobile ? ((localDiscovery && discoveryPanel) || draftEditor || savedMeaningAddition) : undefined}
          assistantMode={localDiscovery || (personalEditing && assistantOpen)}
          initialGroup={selectedGroupResult?.group}
          open={mobileDetailOpen && Boolean(localDiscovery || detailSelection || personalDraft) && !presentation?.organizerOpen}
          onClose={localDiscovery ? closeDiscovery : () => updateSearchState({ mobileDetailOpen: false })}
          userId={userId}
          contentLanguageCode={searchLanguage}
          translationLang={translationLang}
          interfaceLanguage={interfaceLanguage}
          userLists={userLists}
          currentCollection={useViewedListFilter ? viewedList ?? undefined : undefined}
          dictionaryIdInSummary={dictionaryId}
                  onEditPersonal={editPersonal}
                  onArchived={handleArchived}
                  onOpenCopied={handleOpenCopied}
          onListsUpdated={async () => {
            if (useViewedListFilter || searchState.labelId) invalidateFreshness();
            await reloadLists();
            if (useViewedListFilter || searchState.labelId) void runSearch(true);
            notifyListsUpdated();
          }}
          onOpenListMembership={onOpenListMembership}
          onTrainWord={onTrainWord}
        />
      </div>
    </div>
    </LibraryAssistantMeaning.Provider>
  );
}
