import { isDictionarySourceList } from "@/lib/dictionary/sourceProfile";
import type {OnboardingLanguage} from '@/lib/onboardingI18n';
import {unavailableReceivedSelection} from '@/lib/collections/sharing/sharedTrainingSelection';
import { useUserEventHints } from "@/lib/events/userEventHints";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActiveTrainingScope, WordListSummary, WordListType } from "@/lib/types";
import {
  fetchActiveTrainingScope,
  fetchAvailableLists,
  fetchListSummaryById,
  updateActiveTrainingScope,
} from "../trainingService";
import { measureTrainingTransitionStage } from "./trainingTransitionTiming";

type SelectedListScope = {
  listId: string;
  listType: WordListType;
};

type ListUpdatedCallbacks = {
  requireFresh?: boolean;
  signal?: AbortSignal;
  confirmed?: (snapshot: CatalogSnapshot) => void;
  onResolvedActiveList?: (
    list: WordListSummary,
    scope: ActiveTrainingScope,
  ) => void;
  onPrimaryFallback?: (
    list: WordListSummary,
    scope: ActiveTrainingScope,
  ) => void;
};

export type TrainingListCatalogStatus = "loading" | "ready" | "error";

const isTrainingEligibleList = (list: WordListSummary) =>
  !isDictionarySourceList(list);

type CatalogSnapshot = { scope: ActiveTrainingScope | null; lists: WordListSummary[] };
type WakeResult = "unchanged" | "changed" | "failed";
type CatalogWake = {
  owner: string;
  before: string;
  request: AbortController;
  done: Promise<WakeResult>;
  finish: (result: WakeResult) => void;
  result?: WakeResult;
};

function catalogSelectionKey({ scope, lists }: CatalogSnapshot) {
  return JSON.stringify([scope, lists.filter(list => list.ownership !== "received" && isTrainingEligibleList(list))
    .map(list => [list.type, list.id])]);
}

export function useTrainingActiveList(params: {
  userId?: string;
  language: string;
  showSettings: boolean;
  initialTransitionId?: string;
  interfaceLanguage?: OnboardingLanguage;
}) {
  const { userId, language, showSettings, initialTransitionId,interfaceLanguage="en" } = params;
  const [wordListId, setWordListId] = useState<string | null>(null);
  const [wordListType, setWordListType] = useState<WordListType | null>(null);
  const [wordListLabel, setWordListLabel] = useState<string>("");
  const [activeList, setActiveList] = useState<WordListSummary | null>(null);
  const [activeTrainingScope, setActiveTrainingScope] =
    useState<ActiveTrainingScope | null>(null);
  const [readableLists, setReadableLists] = useState<WordListSummary[]>([]);
  const [listCatalogStatus, setListCatalogStatus] =
    useState<TrainingListCatalogStatus>("loading");
  const [scopeReadError,setScopeReadError]=useState<string|null>(null);
  const [catalogOwner, setCatalogOwner] = useState<{userId: string; language: string} | null>(null);
  const [listHydrated, setListHydrated] = useState(false);
  const [hydratedLanguage, setHydratedLanguage] = useState<string | null>(null);
  const currentLanguageRef = useRef(language);
  const listRequestIdRef = useRef(0);
  const scopeRefreshIdRef = useRef(0);
  const languageGenerationRef = useRef(0);
  const initialHydrationTransitionIdRef = useRef(initialTransitionId);

  const applyList = useCallback((list: WordListSummary) => {
    setWordListId(list.id);
    setWordListType(list.type);
    setWordListLabel(list.name);
    setActiveList(list);
    if(list.ownership==='received')setReadableLists(current=>[...current.filter(row=>row.id!==list.id||row.type!==list.type),list]);
  }, []);

  const applyUnavailableSelection=useCallback((scope:ActiveTrainingScope)=>{
    const unavailable=unavailableReceivedSelection(scope,interfaceLanguage);if(unavailable)applyList(unavailable);
  },[applyList,interfaceLanguage]);
  const pendingSelection=useRef<{scope:string}|null>(null);
  const [savingSelection,setSavingSelection]=useState<{scope:string}|null>(null);
  const selectionScope=useRef('');const nextSelectionScope=JSON.stringify([userId,language]);
  if(selectionScope.current!==nextSelectionScope){selectionScope.current=nextSelectionScope;pendingSelection.current=null;}
  const wake = useRef<CatalogWake | null>(null);
  const flushSelectionHints = useRef<() => void>(() => {});
  useEffect(() => () => {
    wake.current?.request.abort();
    wake.current?.finish("failed");
    wake.current = null;
  }, [userId, language]);
  const catalogAbort=useRef<AbortController|null>(null);
  useEffect(() => () => {
    catalogAbort.current?.abort();
    scopeRefreshIdRef.current += 1;
  }, [userId, language]);
  const clearList = useCallback(() => {
    setWordListId(null);
    setWordListType(null);
    setWordListLabel("");
    setActiveList(null);
  }, []);

  useEffect(() => {
    currentLanguageRef.current = language;
    listRequestIdRef.current += 1;
    scopeRefreshIdRef.current += 1;
    languageGenerationRef.current += 1;
    setReadableLists([]);
    setListCatalogStatus("loading");
    setCatalogOwner(null);
    setListHydrated(false);
    setHydratedLanguage(null);
    setActiveTrainingScope(null);
    clearList();
  }, [clearList, language, userId]);

  const refreshAvailableLists = useCallback(async () => {
    if (!userId) return [];
    const requestId = ++listRequestIdRef.current;
    const requestedLanguage = language;
    // Navigation revalidates the same catalog; keep usable setup visible meanwhile.
    // Owner/language changes reset status to loading in the scoping effect above.
    setListCatalogStatus((current) => current === "ready" ? "ready" : "loading");
    catalogAbort.current?.abort();const abort=new AbortController();catalogAbort.current=abort;
    try {
      const owned = await fetchAvailableLists(userId, language);
      const lists=owned;
      if (
        requestId === listRequestIdRef.current &&
        requestedLanguage === currentLanguageRef.current
      ) {
        setReadableLists(current=>[...lists,...current.filter(row=>row.ownership==='received'&&!lists.some(owned=>owned.id===row.id&&owned.type===row.type))]);
        setCatalogOwner({userId, language: requestedLanguage});
        setListCatalogStatus("ready");
      }
      return lists;
    } catch {
      if (
        requestId === listRequestIdRef.current &&
        requestedLanguage === currentLanguageRef.current
      ) {
        // An unavailable catalog is not an empty catalog. Keep the last
        // successful snapshot so callers cannot revoke a saved run because
        // a transient request failed.
        setCatalogOwner({userId, language: requestedLanguage});
        setListCatalogStatus("error");
      }
      return [];
    }
  }, [language, userId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const hydrateActiveList = async () => {
      setListHydrated(false);
      setHydratedLanguage(null);
      let active:ActiveTrainingScope;
      try{active=await fetchActiveTrainingScope({userId,languageCode:language});}
      catch{if(!cancelled)setScopeReadError(JSON.stringify([userId,language]));return;}
      if(cancelled)return;
      setScopeReadError(null);
      setActiveTrainingScope(active);

      if (active.activeListId) {
        if(active.activeListOwnership==='received'&&!active.isValid){applyUnavailableSelection(active);setHydratedLanguage(language);setListHydrated(true);return;}
        const listType = active.activeListType ?? "curated";
        const resolved = await fetchListSummaryById({
          userId,
          listId: active.activeListId,
          listType,
        });
        if (cancelled) return;

        if (!resolved && active.activeListOwnership==='received'){applyUnavailableSelection(active);setHydratedLanguage(language);setListHydrated(true);return;}
        if (!resolved) {
          await updateActiveTrainingScope({
            userId,
            languageCode: language,
            listId: null,
            listType: null,
          });
          setActiveTrainingScope((current) =>
            current ? { ...current, activeListId: null, activeListType: null } : current,
          );
          clearList();
          setHydratedLanguage(language);
          setListHydrated(true);
          return;
        }

        if (!isTrainingEligibleList(resolved)) {
          await updateActiveTrainingScope({
            userId,
            languageCode: language,
            listId: null,
            listType: null,
          });
          setActiveTrainingScope((current) =>
            current ? { ...current, activeListId: null, activeListType: null } : current,
          );
          clearList();
          setHydratedLanguage(language);
          setListHydrated(true);
          return;
        }

        applyList(resolved);
      } else {
        clearList();
      }
      setHydratedLanguage(language);
      setListHydrated(true);
    };
    const hydrationTransitionId = initialHydrationTransitionIdRef.current;
    initialHydrationTransitionIdRef.current = undefined;
    void (hydrationTransitionId
      ? measureTrainingTransitionStage(
          hydrationTransitionId,
          "training.active-scope-hydration",
          hydrateActiveList,
        )
      : hydrateActiveList());
    return () => {
      cancelled = true;
    };
  }, [applyList, applyUnavailableSelection, clearList, language, userId]);

  useEffect(() => {
    void refreshAvailableLists();
  }, [refreshAvailableLists, showSettings]);

  const scopedReadableLists=useMemo(()=>catalogOwner?.userId===userId&&catalogOwner?.language===language?readableLists:[],[catalogOwner,userId,language,readableLists]);
  const trainingAvailableLists = useMemo(
    () => scopedReadableLists.filter(isTrainingEligibleList),
    [scopedReadableLists],
  );

  const resolveListValue = useCallback(
    (value: string) => {
      const [type, id] = value.split(":") as [WordListType, string];
      return (
        trainingAvailableLists.find(
          (list) => list.id === id && list.type === type,
        ) ?? null
      );
    },
    [trainingAvailableLists],
  );

  useEffect(() => {
    if (listHydrated && !wordListId && trainingAvailableLists.length > 0) {
      applyList(trainingAvailableLists[0]);
    }
  }, [applyList, trainingAvailableLists, listHydrated, wordListId]);

  const persistListChange = useCallback(
    async (
      list: WordListSummary,
      scopeOverrides: { activeScenario?: string } = {},
    ) => {
      const scope=selectionScope.current;
      if (!isTrainingEligibleList(list)||pendingSelection.current?.scope===scope) return null;
      scopeRefreshIdRef.current += 1;
      const lease={scope};pendingSelection.current=lease;setSavingSelection(lease);
      try{

      if(list.ownership==='received'&&userId){
        const expected=selectionScope.current;
        const result=await updateActiveTrainingScope({userId,languageCode:language,listId:list.id,listType:list.type,activeScenario:scopeOverrides.activeScenario});
        if(pendingSelection.current!==lease||selectionScope.current!==expected||result.error||!result.scope?.isValid||result.scope.activeListId!==list.id||result.scope.activeListType!==list.type||result.scope.languageCode!==language)return null;
        setActiveTrainingScope(result.scope);applyList(list);return {listId:list.id,listType:list.type} satisfies SelectedListScope;
      }
      applyList(list);

      if (userId) {
        const result = await updateActiveTrainingScope({
          userId,
          languageCode: language,
          listId: list.id,
          listType: list.type,
          activeScenario: scopeOverrides.activeScenario,
        });
        if (result.scope) {
          setActiveTrainingScope(result.scope);
        }
      }

      return {
        listId: list.id,
        listType: list.type,
      } satisfies SelectedListScope;
      } finally {
        if (pendingSelection.current === lease) {
          pendingSelection.current = null;
          setSavingSelection(null);
          flushSelectionHints.current();
        }
      }
    },
    [applyList, language, userId],
  );

  const handleListsUpdated = useCallback(
    async (callbacks: ListUpdatedCallbacks = {}) => {
      if (!userId) return null;
      // The authoritative post-mutation snapshot supersedes any older
      // list-only query, while later list-only observations remain allowed.
      listRequestIdRef.current += 1;
      const refreshId = ++scopeRefreshIdRef.current;
      const languageGeneration = languageGenerationRef.current;
      const requestedLanguage = language;
      const isCurrentRequest = () =>
        !callbacks.signal?.aborted && refreshId === scopeRefreshIdRef.current &&
        languageGeneration === languageGenerationRef.current &&
        requestedLanguage === currentLanguageRef.current;

      catalogAbort.current?.abort();const abort=new AbortController();catalogAbort.current=abort;
      let lists: WordListSummary[];
      try {
        lists = callbacks.signal
          ? await fetchAvailableLists(userId, language, callbacks.signal)
          : await fetchAvailableLists(userId, language);
      } catch {
        if (isCurrentRequest()) {
          setCatalogOwner({userId, language: requestedLanguage});
          setListCatalogStatus("error");
        }
        return null;
      }
      if (!isCurrentRequest()) return null;
      setReadableLists(current=>[...lists,...current.filter(row=>row.ownership==='received'&&!lists.some(owned=>owned.id===row.id&&owned.type===row.type))]);
      setCatalogOwner({userId, language: requestedLanguage});
      setListCatalogStatus("ready");

      let active:ActiveTrainingScope;
      try {
        active = await fetchActiveTrainingScope({
          userId, languageCode: language,
          ...(callbacks.requireFresh && {requireFresh: true}),
          ...(callbacks.signal && {signal: callbacks.signal}),
        });
      } catch {
        if (isCurrentRequest()) setScopeReadError(JSON.stringify([userId, language]));
        return null;
      }
      if(!isCurrentRequest())return null;
      setScopeReadError(null);
      setHydratedLanguage(language);setListHydrated(true);
      setActiveTrainingScope(active);
      if (active.activeListId) {
        if (active.activeListOwnership === "received" && !active.isValid) {
          applyUnavailableSelection(active);
          callbacks.confirmed?.({scope: active, lists});
          return null;
        }
        const listType = active.activeListType ?? "curated";
        const resolved = await fetchListSummaryById({
          userId,
          listId: active.activeListId,
          listType,
          ...(callbacks.signal && {signal: callbacks.signal}),
        });
        if (!isCurrentRequest()) return null;
        if(!resolved&&active.activeListOwnership==='received'){applyUnavailableSelection(active);return null;}
        if (resolved && isTrainingEligibleList(resolved)) {
          applyList(resolved);
          callbacks.onResolvedActiveList?.(resolved, active);
          callbacks.confirmed?.({scope:active, lists});
          return resolved;
        }
      }

      if (!active.activeListId) callbacks.confirmed?.({scope:active, lists});
      const primary = lists.find(isTrainingEligibleList);
      if (primary) {
        applyList(primary);
        callbacks.onPrimaryFallback?.(primary, active);
        return primary;
      }

      clearList();
      return null;
    },
    [applyList, applyUnavailableSelection, clearList, language, userId],
  );

  // A different tab can change the active scope without a collections event.
  // Keep the scope safety read on its original schedule even when nobody is
  // interacting. Received material also keeps its full access reconciliation.
  const checkIdleScope = async () => {
    if (!userId || pendingSelection.current) return;
    if (!activeTrainingScope || activeTrainingScope.activeListOwnership === "received" ||
        activeList?.ownership === "received" || listCatalogStatus !== "ready" || scopeReadError) {
      await handleListsUpdated({requireFresh: true});
      return;
    }
    const generation = scopeRefreshIdRef.current;
    const owner = selectionScope.current;
    const lifetime = catalogAbort.current?.signal;
    const current = () => !lifetime?.aborted && owner === selectionScope.current &&
      generation === scopeRefreshIdRef.current && !pendingSelection.current;
    try {
      const observed = await fetchActiveTrainingScope({userId, languageCode: language, requireFresh: true});
      if (current() && JSON.stringify(observed) !== JSON.stringify(activeTrainingScope)) {
        await handleListsUpdated({requireFresh: true});
      }
    } catch {
      if (current()) setScopeReadError(owner);
    }
  };
  // Capture this before queuing the read: the same trusted input may start a run.
  // Both the scheduler and Start observe the result for this wake and owner.
  const beginWake = (before = catalogSelectionKey({scope: activeTrainingScope, lists: readableLists})) => {
    if (wake.current && !wake.current.result) return wake.current;
    let finish!: (result: WakeResult) => void;
    const done = new Promise<WakeResult>(resolve => { finish = resolve; });
    const check: CatalogWake = {
      owner: selectionScope.current,
      before,
      request: new AbortController(),
      done,
      finish(result) {
        if (check.result) return;
        clearTimeout(deadline);
        check.result = result;
        finish(result);
      },
    };
    // Include time queued behind another read or an optimistic write.
    const deadline = setTimeout(() => {
      check.request.abort();
      check.finish("failed");
    }, 10_000);
    wake.current = check;
    return check;
  };
  const fullHintRead = async () => {
    const check = wake.current;
    if (!check || check.result || check.owner !== selectionScope.current) {
      return handleListsUpdated();
    }
    let outcome: WakeResult = "failed";
    try {
      const read = handleListsUpdated({
        requireFresh: true,
        signal: check.request.signal,
        confirmed: snapshot => {
          outcome = check.before === catalogSelectionKey(snapshot) ? "unchanged" : "changed";
        },
      });
      await Promise.race([read, check.done]);
    } finally {
      check.finish(outcome);
    }
  };
  flushSelectionHints.current = useUserEventHints(userId, ["collections.changed"], fullHintRead,
    () => Boolean(pendingSelection.current), checkIdleScope, beginWake);
  const ensureFreshCatalogForStart = async () => {
    let check = wake.current;
    if (!check) return true;
    if (check.owner !== selectionScope.current || pendingSelection.current) return false;
    if (check.result === "failed") {
      check = beginWake(check.before);
      void fullHintRead().catch(() => {});
    }
    const result = await check.done;
    if (check !== wake.current || check.owner !== selectionScope.current) return false;
    if (result !== "failed") wake.current = null;
    return result === "unchanged";
  };
  const activeListValue = wordListId
    ? `${wordListType ?? "curated"}:${wordListId}`
    : trainingAvailableLists[0]
      ? `${trainingAvailableLists[0].type}:${trainingAvailableLists[0].id}`
      : "";

  const listOptions = useMemo(
    () =>
      trainingAvailableLists.map((list) => ({
        value: `${list.type}:${list.id}`,
        label: list.name,
        ...(list.ownership?{ownership:list.ownership}:{}),
        ...(list.ownership==='received'&&list.available_item_count===0?{disabled:true}:{}),
      })),
    [trainingAvailableLists],
  );

  const editableLists=useMemo(()=>scopedReadableLists.filter(list=>list.ownership!=="received"),[scopedReadableLists]);
  const rememberTrainingReferences=useCallback((ids:string[],rows:WordListSummary[])=>{
    const requested=new Set(ids);setReadableLists(current=>[...current.filter(row=>row.ownership!=='received'||!requested.has(row.id)),...rows.filter(row=>row.ownership==='received')]);
  },[]);
  return {
    rememberTrainingReferences,
    ensureFreshCatalogForStart,
    selectionSaving:Boolean(savingSelection&&savingSelection===pendingSelection.current&&savingSelection.scope===selectionScope.current),
    activeList,
    activeTrainingScope,
    activeListValue,
    availableLists: editableLists,
    readableLists: scopedReadableLists,
    handleListsUpdated,
    hydratedLanguage,
    // A new owner/language must never observe the previous catalogue as ready,
    // including the render before the scoping effect clears local state.
    listCatalogStatus: scopeReadError===JSON.stringify([userId,language])?"error" as const:catalogOwner?.userId === userId && catalogOwner?.language === language ? listCatalogStatus : "loading" as TrainingListCatalogStatus,
    listHydrated,
    listOptions,
    persistListChange,
    refreshAvailableLists,
    applyListLocal: applyList,
    resolveListValue,
    wordListId,
    wordListLabel,
    wordListType,
  };
}
