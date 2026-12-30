"use client";
import { formatMessage, localizedField } from "@/lib/i18n/catalog";

import { LibraryActiveTrainingEntry } from "@/components/training/wordlist/GlobalAssistantContext";
import { dictionarySourceProfile } from "@/lib/dictionary/sourceProfile";
import {CollectionSelectionContext} from "@/components/library/sharing/CollectionSelectionContext";

import type { AssistantAllowanceKind } from "@/lib/platform/assistantAllowanceContract";
import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Folders, List, Play, Share2 } from "lucide-react";
import { EditorialCatalog, hasEditorialCollections } from "@/components/library/catalog/EditorialCatalog";
import type { CollectionPreview } from "@/lib/collectionPreview";
import { useCollectionArtwork } from "@/components/library/catalog/useFeaturedCollection";
import { IconAction } from "@/components/practice/ui/IconAction";
import { catalogCopy } from "@/components/library/catalog/copy";
import type { CollectionSourceRead } from "@/components/library/sharing/SelectedCollectionSourceStatus";
import {SharedCollectionsWorkspace} from '@/components/library/sharing/SharedCollectionsWorkspace';
import {useReceivedSource} from '@/components/library/sharing/useReceivedSource';
import {InvitationInput} from '@/components/library/sharing/InvitationInput';
import {InvitationPreview} from '@/components/library/sharing/InvitationPreview';
import {SharedResourceInvitation} from '@/components/library/sharing/SharedResourceInvitation';
import {SharedLabelContents} from '@/components/library/sharing/SharedLabelContents';
import {forgetShareInvitation} from '@/lib/collections/sharing/shareInvitationIntake';
import {ONBOARDING_SKIP_INVITATION} from '@/lib/onboarding/signals';
import { PersonalCollections, type CollectionCatalogScopeRequest } from "@/components/library/organization/PersonalCollections";
import { organizationCopy } from "@/components/library/organization/copy";
import { BackLayerScope, retainedDetailCount, useBackLayer } from "./useBackLayer";
import navigation from "./LibraryDestination.module.css";
import { LinkedCollectionEntry } from "./LinkedCollectionEntry";
import organization from "@/components/library/organization/organization.module.css";
import { getUiMessages } from "@/lib/uiMessages";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import workspace from "@/components/practice/library/libraryWorkspace.module.css";
import {
  createDictionarySearchTabState,
  DictionarySearchTab,
  type DictionarySearchTabState,
} from "@/components/training/wordlist/DictionarySearchTab";
import type { KeyedEditorDraft } from "@/components/training/wordlist/dictionarySearchTabState";
import type { LibraryEntryFilters } from "@/lib/platform/librarySearchScope";
import type { LibraryTrainingSelection } from "@/lib/vocabulary/selection";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type {
  EntryLearningListMembership,
  WordListSummary,
} from "@/lib/types";

export type LibraryMeaningIntent = {ownerId:string;key:string;entryId:string;headword:string;contentLanguageCode:string;editPersonal?:boolean;preserveSearch?:boolean};

export type LibraryLabelScope = {
  labelId: string;
  labelName?: string;
  query: string;
  category: LibraryTrainingSelection["category"];
  filters: LibraryEntryFilters;
};
export type LibraryNavigationIntent = {
  ownerId: string; key: string; contentLanguageCode: string; editorialId: string;
} | {
  ownerId: string; key: string; contentLanguageCode: string; labelScope: LibraryLabelScope;
} | LibraryMeaningIntent | {ownerId:string;key:string;dictionaryId:string;contentLanguageCode:string} | {ownerId:string; key:string; editorDrafts:KeyedEditorDraft[]; query:string; contentLanguageCode:string} | { ownerId:string; key:string; collection:{id:string;name:string;ownership?:'owned'|'received'}; contentLanguageCode:string };

export type LibraryTab = "words" | "editorial" | "collections" | "shared";

// Render one entry for each actual step so a second quick Back can still
// return to the preceding tab without waiting for a replacement entry.
function LibraryTabBackStep({onBack, onForward, hiddenSteps}: {onBack: () => void; onForward: () => void; hiddenSteps:number}) {
  useBackLayer(true, onBack, -3, onForward, hiddenSteps);
  return null;
}

type Props = {
  listsPending?: boolean;
  collectionIds?: Map<string, string>;
  retainedTab?: React.MutableRefObject<LibraryTab>;
  activeTrainingEntryId?: string | null;
  onboardingSearch?:{key:string;query:string}|null;
  invitationCode?: string | null;
  onInvitationConsumed?:()=>void;
  meaningIntent?: LibraryNavigationIntent | null;
  premiumOfferOpen?: boolean;
  onExplorePremium?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
  open: boolean;
  userId: string;
  language: string;
  translationLang: string | null;
  interfaceLanguage: OnboardingLanguage;
  lists: WordListSummary[];
  activeList: WordListSummary | null;
  onReloadLists: () => Promise<void>;
  onOpenListMembership?: (membership: EntryLearningListMembership) => void;
  catalogRequest?: {ownerId: string; language: string; tab?: "words"; listId?: string; pickId?: string} | null;
  onPracticeFeatured?: (preview: CollectionPreview) => void;
  canPracticeFeatured?: (preview: CollectionPreview) => boolean;
  onTrainSelection?:(selection:import("@/lib/vocabulary/libraryTrainingHandoff").LibraryTrainingHandoff)=>void;
  trainingNotice?: string;
  onTrainWord?: (wordId: string) => void;
};

export function LibraryDestination(props: Props) {
  return <LinkedCollectionEntry key={props.userId} userId={props.userId}
    open={props.open && !props.invitationCode} locale={props.interfaceLanguage}>
    {initial => <LibraryDestinationSession {...props} linkedCollection={initial} />}
  </LinkedCollectionEntry>;
}

function LibraryDestinationSession({
  listsPending, retainedTab, collectionIds, activeTrainingEntryId, open,
  invitationCode,
  onInvitationConsumed,
  userId,
  language,
  translationLang,
  interfaceLanguage,
  lists,
  activeList,
  onReloadLists,
  onOpenListMembership,
  onTrainWord,onTrainSelection,onPracticeFeatured,canPracticeFeatured,catalogRequest,
  trainingNotice,
  meaningIntent,
  premiumOfferOpen,
  onExplorePremium,
  onboardingSearch, linkedCollection,
}: Props & {linkedCollection?:WordListSummary}) {
  const organizationEnabled = process.env.NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED === "true";
  const linkedLanguage = linkedCollection?.primary_language_code || linkedCollection?.language_code || language;
  const [searchState, setSearchState] = useState<DictionarySearchTabState>(() => {
    const initial = createDictionarySearchTabState();
    if (!linkedCollection || organizationEnabled) return initial;
    return {...initial, languageCode:linkedLanguage, applyListFilter:true,
      collectionId:linkedCollection.id, collectionOwnership:"owned", collectionProgress:"all"};
  });
  const sharingEnabled=process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true';
  const [pendingCode,setPendingCode]=useState(sharingEnabled?invitationCode??null:null);
  const [catalogLabel,setCatalogLabel]=useState<CollectionCatalogScopeRequest>();
  const featured = useCollectionArtwork(lists, language).get(searchState.collectionId ?? "");
  const editorialEnabled = hasEditorialCollections(lists, language);
  // Only deliberate moves inside Library have a local parent. Entry from
  // training, a shared link or an assistant action starts a new trail.
  const [tabs, setTabs] = useState<{tab:LibraryTab; details:number}[]>([{tab:pendingCode ? "shared" : linkedCollection && organizationEnabled ? "collections" : retainedTab?.current ?? "words", details:0}]);
  const requestedTab = tabs[tabs.length - 1].tab;
  useEffect(() => { if (retainedTab) retainedTab.current = requestedTab; }, [requestedTab, retainedTab]);
  const setDestination = React.useCallback((tab: LibraryTab) => setTabs([{tab, details:0}]), []);
  const visitTab = React.useCallback((tab: LibraryTab) => {
    const details = retainedDetailCount();
    setTabs(current => {
      const previous = current[current.length - 1];
      if (previous.tab === tab) return current;
      // Visiting a tab again must not create an endless Back loop.
      return [...current.slice(0, -1).filter(step => step.tab !== tab), {...previous, details}, {tab, details:0}];
    });
  }, []);
  const destination = requestedTab === "editorial" && !editorialEnabled ? "words" : requestedTab;
  useEffect(() => {
    if (!listsPending && !editorialEnabled && tabs.some(step => step.tab === "editorial")) {
      setTabs(current => current.length > 1 ? current.filter(step => step.tab !== "editorial") : [{tab:"words", details:0}]);
    }
  }, [editorialEnabled, tabs, listsPending]);
  const previousTab = () => setTabs(current => current.length > 1 ? current.slice(0, -1) : current);
  const lastInvitation=React.useRef<string|null>(pendingCode);
  useEffect(()=>{if(sharingEnabled&&invitationCode&&lastInvitation.current!==invitationCode){lastInvitation.current=invitationCode;setPendingCode(invitationCode);setDestination('shared');}},[sharingEnabled,invitationCode,setDestination]);
  const groupSharingEnabled=process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED==='true';
  const [sharedLabelSelection,setSharedLabelSelection]=useState<{id:string;name:string}|null>(null);
  const openCatalogLabel=(id:string,name:string,ownership:'owned'|'received')=>{
    setCatalogLabel(previous=>({userId,id,name,kind:ownership==='received'?'group':'label',request:(previous?.request??0)+1}));
    setSharedLabelSelection(null);visitTab('collections');
  };
  const [inputOpen,setInputOpen]=useState(false);
  useEffect(() => {
    const closeInput = () => setInputOpen(false);
    window.addEventListener(ONBOARDING_SKIP_INVITATION, closeInput);
    return () => window.removeEventListener(ONBOARDING_SKIP_INVITATION, closeInput);
  }, []);
  const [sharedView,setSharedView]=useState<'owned'|'received'>('owned');
  useBackLayer(open && destination === "shared" && sharedView === "received" && !inputOpen && !pendingCode,
    () => setSharedView("owned"), -1);
  const [pickedOwn,setPickedOwn]=useState<{userId:string;row:WordListSummary;pending:boolean;error:boolean;fresh:boolean}|null>(null);
  const [receivedSourceId,setReceivedSourceId]=useState<string|null>(null);
  const selectedReceivedId=sharingEnabled&&searchState.applyListFilter&&searchState.collectionId&&(searchState.collectionOwnership==='received'||(searchState.collectionOwnership!=='owned'&&(searchState.collectionId===receivedSourceId||lists.some(list=>list.id===searchState.collectionId&&list.ownership==='received'))) )?searchState.collectionId:null;
  useEffect(()=>{if(selectedReceivedId)setReceivedSourceId(selectedReceivedId);},[selectedReceivedId]);
  const receivedRead=useReceivedSource(userId,selectedReceivedId,sharingEnabled&&open&&destination==='words');
  const receivedSource:WordListSummary|null=receivedRead.source?{id:receivedRead.source.id,name:receivedRead.source.name,type:'user',ownership:'received',created_at:receivedRead.source.createdAt}:null;
  const closeInvitation=()=>{onInvitationConsumed?.();try{forgetShareInvitation(window.sessionStorage);}catch{}setPendingCode(null);setInputOpen(false);setSharedView('received');};
  const refreshOwnChoice=React.useCallback((choice:NonNullable<typeof pickedOwn>)=>{
    const waiting={...choice,pending:true,error:false};setPickedOwn(waiting);
    void Promise.resolve().then(()=>onReloadLists()).then(()=>setPickedOwn(current=>current===waiting?{...waiting,pending:false,fresh:false}:current)).catch(()=>setPickedOwn(current=>current===waiting?{...waiting,pending:false,fresh:false,error:true}:current));
  },[onReloadLists]);
  const lastIntent = React.useRef<string>();
  useEffect(()=>{
    if(!meaningIntent || meaningIntent.ownerId!==userId || lastIntent.current===meaningIntent.key)return;
    lastIntent.current=meaningIntent.key;
    setDestination("words");
    if ("dictionaryId" in meaningIntent) {
      setReceivedSourceId(null);
      setPickedOwn(null);
      setSearchState({...createDictionarySearchTabState(),languageCode:meaningIntent.contentLanguageCode,
        dictionaryId:meaningIntent.dictionaryId,assistantDictionaryId:meaningIntent.dictionaryId});
      return;
    }
    if ("editorDrafts" in meaningIntent) {
      setReceivedSourceId(null);
      setPickedOwn(null);
      setSearchState({...createDictionarySearchTabState(), languageCode:meaningIntent.contentLanguageCode,
        query:meaningIntent.query, editorDrafts:meaningIntent.editorDrafts});
      return;
    }
    if ("labelScope" in meaningIntent) {
      const {labelId, labelName, query, category, filters} = meaningIntent.labelScope;
      setReceivedSourceId(null);
      setPickedOwn(null);
      setSearchState({...createDictionarySearchTabState(), languageCode:meaningIntent.contentLanguageCode,
        labelId, labelName, query, searchCategory:category, entryFilters:filters});
      return;
    }
    if ("editorialId" in meaningIntent) {
      setReceivedSourceId(null);
      setPickedOwn(null);
      setSearchState({...createDictionarySearchTabState(), languageCode:meaningIntent.contentLanguageCode,
        applyListFilter:true, collectionId:meaningIntent.editorialId, collectionProgress:"all", collectionOwnership:null});
      return;
    }
    if ("collection" in meaningIntent) {
      const row = {...meaningIntent.collection, type:"user" as const, ownership:meaningIntent.collection.ownership ?? "owned"};
      setReceivedSourceId(row.ownership === "received" ? row.id : null);
      if (row.ownership === "owned") refreshOwnChoice({userId,row,pending:true,error:false,fresh:true});
      else setPickedOwn(null);
      setSearchState({...createDictionarySearchTabState(), languageCode:meaningIntent.contentLanguageCode,
        applyListFilter:true, collectionId:row.id, collectionProgress:"all", collectionOwnership:row.ownership});
      return;
    }
    setSearchState(current => {
      const preserve = meaningIntent.preserveSearch && (current.languageCode ?? language) === meaningIntent.contentLanguageCode;
      return {
        ...(preserve ? current : createDictionarySearchTabState()),
        query: preserve ? current.query : meaningIntent.headword,
        languageCode: meaningIntent.contentLanguageCode,
        selectedHeadwordGroupId: null,
        detailSelection: {
          entryId: meaningIntent.entryId,
          openingFromNavigation: true,
          editPersonal: meaningIntent.editPersonal,
          headword: meaningIntent.headword,
          contentLanguageCode: meaningIntent.contentLanguageCode,
        },
        mobileDetailOpen: true,
      };
    });
  }, [meaningIntent, userId, language, refreshOwnChoice, setDestination]);
  const lastOnboardingSearch=React.useRef<string>();
  useEffect(()=>{if(!onboardingSearch||lastOnboardingSearch.current===onboardingSearch.key)return;lastOnboardingSearch.current=onboardingSearch.key;setDestination('words');setSearchState({...createDictionarySearchTabState(),query:onboardingSearch.query});},[onboardingSearch,setDestination]);
  const [hasOpened, setHasOpened] = useState(open);
  useEffect(() => {
    if (open) setHasOpened(true);
  }, [open]);
  const viewedList = activeList ?? lists[0] ?? null;
  const ownChoice=pickedOwn?.userId===userId&&pickedOwn.row.id===searchState.collectionId?pickedOwn:null;
  // A list in another language is absent from the current training catalogue.
  // Limit the resolved link to its own Words filter, never the editing menus.
  const wordSources = linkedCollection && linkedLanguage !== language &&
    searchState.collectionId === linkedCollection.id && searchState.collectionOwnership === "owned" &&
    !lists.some(row => row.id === linkedCollection.id) ? [...lists, linkedCollection] : lists;
  const sourceLists = ownChoice?.pending && ownChoice.fresh && !wordSources.some(row => row.id === ownChoice.row.id)
    ? [...wordSources, ownChoice.row] : wordSources;
  const editorialStarter = lists.find(list =>
    list.type === "curated" && list.language_code === language && list.is_starter,
  );
  const [catalogVisited, setCatalogVisited] = useState(false);
  const catalogOpener = React.useRef<HTMLButtonElement | null>(null);
  React.useLayoutEffect(() => {
    if (!open || destination !== "editorial") return;
    const opener = catalogOpener.current;
    catalogOpener.current = null;
    if (opener?.isConnected && !opener.closest("[hidden]")) opener.focus({preventScroll: true});
  }, [open, destination]);
  const openEditorial = React.useCallback((collection: WordListSummary, opener: HTMLButtonElement | null) => {
    catalogOpener.current = opener;
    setReceivedSourceId(null);
    setPickedOwn(null);
    setSearchState({
      ...createDictionarySearchTabState(),
      languageCode: language,
      applyListFilter: true,
      collectionId: collection.id,
      collectionOwnership: null,
    });
    if (opener) visitTab("words");
    else setDestination("words");
  }, [language, visitTab, setDestination]);
  const [pickRequest, setPickRequest] = useState<{pickId: string; language: string}>();
  const handledCatalogRequest = React.useRef<Props["catalogRequest"]>(null);
  React.useLayoutEffect(() => {
    if (!open || !catalogRequest || handledCatalogRequest.current === catalogRequest) return;
    if (catalogRequest.ownerId !== userId || catalogRequest.language !== language || pendingCode) {
      handledCatalogRequest.current = catalogRequest;
      return;
    }
    // A return from a restored session can arrive before the list catalog.
    if (catalogRequest.pickId && !editorialEnabled) return;
    handledCatalogRequest.current = catalogRequest;
    setPickRequest(catalogRequest.pickId ? {pickId:catalogRequest.pickId, language} : undefined);
    if (catalogRequest.tab === "words") {
      setSearchState({...createDictionarySearchTabState(), languageCode:language});
      setDestination("words");
      return;
    }
    if (!editorialEnabled) return;
    if (catalogRequest.listId) {
      const collection = lists.find(list => list.type === "curated" && list.id === catalogRequest.listId && list.language_code === language);
      if (collection) {
        openEditorial(collection, null);
        return;
      }
    }
    setCatalogVisited(true);
    setDestination("editorial");
  }, [open, catalogRequest, userId, language, editorialEnabled, pendingCode, lists, openEditorial, setDestination]);
  // Keep the search, filters and scroll position across trips to Words.
  const previewUserId = open && destination === "editorial" ? userId : undefined;
  const userLists = useMemo(
    () => lists.filter((list) => list.type === "user" && list.ownership!=="received"),
    [lists],
  );
  const catalog = catalogVisited && editorialEnabled && (
    <LibraryActiveTrainingEntry.Provider value={activeTrainingEntryId ?? null}>
      <EditorialCatalog previewUserId={previewUserId} canPracticeFeatured={canPracticeFeatured}
        pickRequest={pickRequest?.language === language ? pickRequest : undefined}
        onPracticeFeatured={onPracticeFeatured} lists={lists} language={language} locale={interfaceLanguage}
        onOpen={openEditorial} translationLang={translationLang}
        articleActions={{userLists, onListsUpdated:onReloadLists, onOpenListMembership, onTrainWord}} />
    </LibraryActiveTrainingEntry.Provider>
  );
  // Keep a revoked source scoped. A missing row must never turn a handoff into "all dictionaries".
  let sourceRead: CollectionSourceRead | undefined;
  if (selectedReceivedId) {
    sourceRead = {
      collectionId: selectedReceivedId, type: "user",
      status: receivedRead.status === "ready" ? (receivedSource ? "ready" : "unavailable")
        : receivedRead.status === "error" ? "error" : "loading",
      onRetry: () => void receivedRead.refresh(),
    };
  } else if (ownChoice && !wordSources.some(row => row.id === ownChoice.row.id)) {
    sourceRead = {
      collectionId: ownChoice.row.id, type: "user",
      status: ownChoice.pending ? "loading" : ownChoice.error ? "error" : "unavailable",
      onRetry: () => refreshOwnChoice(ownChoice),
    };
  } else if (searchState.applyListFilter && searchState.collectionId
    && !wordSources.some(row => row.id === searchState.collectionId)) {
    sourceRead = {
      collectionId: searchState.collectionId,
      type: searchState.collectionOwnership === "owned" ? "user" : "curated",
      status: "unavailable",
      onRetry: () => void onReloadLists(),
    };
  }
  return (
    <CollectionSelectionContext.Provider value={{userId,languageCode:language,onBrowseSelected:row=>{setReceivedSourceId(row.ownership==='received'?row.id:null);if(row.ownership==='owned'){const choice={userId,row:{id:row.id,name:row.name,type:'user' as const,created_at:row.createdAt},pending:true,error:false,fresh:true};refreshOwnChoice(choice);}}}}>
    <section
      aria-hidden={!open}
      className={`${open ? "flex" : "hidden"} h-full min-h-0 flex-col overflow-hidden`}
    >
      <div
        data-testid="library-workspace"
        className={`${theme.theme} ${workspace.workspace}`}
        data-colour-mode="app"
      >
        <h1 className="sr-only">
          {getUiMessages(interfaceLanguage).library.title}
        </h1>
        {open && tabs.slice(1).map((step, depth) => <LibraryTabBackStep key={depth} onBack={previousTab}
          onForward={() => visitTab(step.tab)} hiddenSteps={tabs[depth].details} />)}
        <LibraryDestinationTabs language={interfaceLanguage} destination={destination} editorialEnabled={editorialEnabled}
          organizationEnabled={organizationEnabled} sharingEnabled={sharingEnabled} onChange={tab => {
            if (tab === "editorial") setCatalogVisited(true);
            visitTab(tab);
          }}/>
        <BackLayerScope enabled={open && destination === "editorial"}>
        {catalog && (
          <div hidden={destination !== "editorial"} className={`${navigation.picks} min-h-0 flex-1 overflow-hidden`}>{catalog}</div>
        )}
        </BackLayerScope>
        <BackLayerScope enabled={open && destination === "shared"}>
        {pendingCode&&<div className={destination==='shared'?'min-h-0 flex-1 flex flex-col':'hidden'}>{groupSharingEnabled?<SharedResourceInvitation onConfirmed={onInvitationConsumed} userId={userId} code={pendingCode} locale={interfaceLanguage} onClose={closeInvitation} onOpen={id=>{closeInvitation();setReceivedSourceId(id);setSearchState({...createDictionarySearchTabState(),applyListFilter:true,collectionId:id,collectionOwnership:'received'});visitTab('words');}} onOpenLabel={(id,name)=>{closeInvitation();if(organizationEnabled)openCatalogLabel(id,name,'received');else setSharedLabelSelection({id,name});}}/>:<InvitationPreview onConfirmed={onInvitationConsumed} userId={userId} code={pendingCode} locale={interfaceLanguage} onClose={closeInvitation} onOpen={(id)=>{closeInvitation();setReceivedSourceId(id);setSearchState({...createDictionarySearchTabState(),applyListFilter:true,collectionId:id,collectionOwnership:'received'});visitTab('words');}}/>}</div>}
        {sharingEnabled&&!pendingCode&&<div className={destination==='shared'?'min-h-0 flex-1 flex flex-col':'hidden'}>{inputOpen?<InvitationInput locale={interfaceLanguage} onCancel={()=>setInputOpen(false)} onSubmit={code=>{setPendingCode(code);setInputOpen(false);}}/>:<SharedCollectionsWorkspace onOpenLabel={organizationEnabled?openCatalogLabel:undefined} userId={userId} ownCollections={userLists} active={open&&destination==='shared'} locale={interfaceLanguage} view={sharedView} onViewChange={setSharedView} onReference={code=>{setPendingCode(code);setInputOpen(false);}} onAdd={()=>setInputOpen(true)} onOpenGroupCollection={(id,ownership)=>{setReceivedSourceId(ownership==='received'?id:null);setSearchState({...createDictionarySearchTabState(),applyListFilter:true,collectionId:id,collectionOwnership:ownership});visitTab('words');}} onOpenOwned={row=>{setReceivedSourceId(null);setSearchState({...createDictionarySearchTabState(),applyListFilter:true,collectionId:row.id,collectionOwnership:'owned'});visitTab('words');}} onOpenReceived={row=>{setReceivedSourceId(row.id);setSearchState({...createDictionarySearchTabState(),applyListFilter:true,collectionId:row.id,collectionOwnership:'received'});visitTab('words');}}/>}</div>}
        {groupSharingEnabled&&sharedLabelSelection&&destination==='shared'&&<SharedLabelContents userId={userId} labelId={sharedLabelSelection.id} name={sharedLabelSelection.name} locale={interfaceLanguage} onClose={()=>setSharedLabelSelection(null)} onReference={code=>{setSharedLabelSelection(null);setPendingCode(code);}} onOpen={id=>{setSharedLabelSelection(null);setReceivedSourceId(id);setSearchState({...createDictionarySearchTabState(),applyListFilter:true,collectionId:id,collectionOwnership:'received'});visitTab('words');}}/>}
        </BackLayerScope>
        <BackLayerScope enabled={open && destination === "collections"}>
        {organizationEnabled && <div data-collections-active={destination === "collections" || undefined} className={destination === "collections" ? "min-h-0 flex-1 overflow-hidden" : "hidden"}>
          <LibraryActiveTrainingEntry.Provider value={activeTrainingEntryId ?? null}>
          <PersonalCollections key={language} collectionIds={collectionIds} initialCollection={linkedCollection} scopeRequest={catalogLabel} active={open && destination === "collections"}
            userId={userId} language={language} locale={interfaceLanguage} collections={userLists} editorialStarter={editorialStarter}
            onReload={onReloadLists} translationLang={translationLang} onTrainSelection={onTrainSelection} trainingNotice={trainingNotice}
            articleActions={{userLists, onListsUpdated:onReloadLists, onOpenListMembership, onTrainWord}}
            onOpen={(collection, filter) => {
              setReceivedSourceId(null);
              if (collection.type === "user" && !userLists.some(list => list.id === collection.id)) {
                refreshOwnChoice({userId,row:collection,pending:true,error:false,fresh:true});
              } else setPickedOwn(null);
              setSearchState({
                ...createDictionarySearchTabState(), languageCode:linkedCollection?.id === collection.id ? linkedLanguage : language, applyListFilter:true,
                collectionId:collection.id, collectionOwnership:collection.type === "user" ? "owned" : null,
                collectionProgress:filter?.progress, collectionContains:filter?.contains,
              });
              visitTab("words");
            }} onOpenReceived={(collection, filter) => {
              setReceivedSourceId(collection.id);
              setPickedOwn(null);
              setSearchState({
                ...createDictionarySearchTabState(), languageCode:language, applyListFilter:true,
                collectionId:collection.id, collectionOwnership:"received",
                collectionProgress:filter?.progress, collectionContains:filter?.contains,
              });
              visitTab("words");
            }} onOpenLabel={label => {
            setReceivedSourceId(null);
            setSearchState({...createDictionarySearchTabState(), labelId: label.id, labelName: label.name});
            visitTab("words");
          }}/>
          </LibraryActiveTrainingEntry.Provider>
        </div>}
        </BackLayerScope>
        <BackLayerScope enabled={open && destination === "words"}>
        {destination === "words" && trainingNotice && <p role="status" className="px-3 py-2">{trainingNotice}</p>}
        <div className={destination === "words" ? "min-h-0 flex-1 overflow-hidden" : "hidden"}>
          {hasOpened || open ? (
            <LibraryActiveTrainingEntry.Provider value={activeTrainingEntryId ?? null}>
            <DictionarySearchTab
              open={open && destination === "words"}
              preload={false}
              userId={userId}
              language={language}
              translationLang={translationLang}
              interfaceLanguage={interfaceLanguage}
              premiumOfferOpen={premiumOfferOpen}
              onExplorePremium={onExplorePremium}
              userLists={userLists}
              collections={receivedSource?[...sourceLists.filter(list=>list.id!==receivedSource.id),receivedSource]:selectedReceivedId?sourceLists.filter(list=>list.id!==selectedReceivedId):sourceLists}
              collectionSourceRead={sourceRead}
              collectionAction={destination === "words" && featured && onPracticeFeatured &&
                canPracticeFeatured?.(featured) !== false && searchState.applyListFilter &&
                !searchState.collectionOwnership && !sourceRead && !searchState.labelId &&
                (searchState.languageCode ?? language) === featured.language && (
                  <IconAction className={navigation.collectionPlay}
                    label={formatMessage(catalogCopy(interfaceLanguage).practiceNamed, {title: featured.title})} title={formatMessage(catalogCopy(interfaceLanguage).practiceNamed, {title: featured.title})}
                    onClick={() => onPracticeFeatured(featured)}>
                    <Play size={16} fill="currentColor" aria-hidden />
                  </IconAction>
                )}
              viewedListId={viewedList?.id ?? null}
              viewedList={viewedList}
              viewedListName={viewedList?.name ?? dictionarySourceProfile().coreListName}
              reloadLists={onReloadLists}
              notifyListsUpdated={() => {}}
              onOpenListMembership={onOpenListMembership}
              onTrainWord={onTrainWord} onTrainSelection={onTrainSelection}
              autoFocusQuery={open}
              searchState={searchState}
              onSearchStateChange={setSearchState}
            />
            </LibraryActiveTrainingEntry.Provider>
          ) : null}
        </div>
        </BackLayerScope>
      </div>
    </section>
    </CollectionSelectionContext.Provider>
  );
}

export function LibraryDestinationTabs({language,destination,editorialEnabled,organizationEnabled,sharingEnabled,onChange}:{
  language: OnboardingLanguage;
  destination: LibraryTab;
  editorialEnabled?: boolean;
  organizationEnabled: boolean;
  sharingEnabled: boolean;
  onChange: (destination: LibraryTab) => void;
}) {
 const copy=organizationCopy(language);
 if(!editorialEnabled&&!organizationEnabled&&!sharingEnabled)return null;
 return <nav className={editorialEnabled ? `${organization.tabs} ${navigation.withCatalog}` : organization.tabs} aria-label={getUiMessages(language).library.title}>
  <button type="button" aria-current={destination==="words"?"page":undefined} onClick={()=>onChange("words")}><List size={14}/>{copy.words}</button>
  {editorialEnabled && <button type="button" aria-current={destination === "editorial" ? "page" : undefined} onClick={() => onChange("editorial")}><BookOpen size={14} aria-hidden="true"/>{catalogCopy(language).tab}</button>}
  {organizationEnabled&&<button type="button" data-onboarding="library-collections" aria-current={destination==="collections"?"page":undefined} onClick={()=>onChange("collections")}><Folders size={14}/>{copy.collections}</button>}
  {sharingEnabled&&<button type="button" data-onboarding="library-shared" aria-current={destination==="shared"?"page":undefined} onClick={()=>onChange("shared")}><Share2 size={14}/>{localizedField("libraryNavigation", "shared")[language]}</button>}
 </nav>;
}
