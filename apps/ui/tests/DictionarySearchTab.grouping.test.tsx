import { CardTranslationLanguagesProvider } from "@/components/practice/article/AdditionalCardTranslation";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createDictionarySearchTabState,
  DictionarySearchTab,
  type DictionarySearchTabState,
} from "@/components/training/wordlist/DictionarySearchTab";
import type { PlatformHeadwordGroupV2 } from "../../../packages/shared/types/platformV2";
import type { DictionaryEntry } from "@/lib/types";
import * as categorySearch from "@/lib/platform/dictionaryCategorySearch";
import {buildLibraryHeadwordGroupResults} from '@/components/training/wordlist/libraryHeadwordGroupResults';

vi.mock("@/components/training/wordlist/DraftWordAudio", () => ({ DraftWordAudio: () => null }));
const fetchGroupPage = vi.fn();
const countLibraryGroups = vi.fn().mockResolvedValue(0);
const readableSources = vi.fn();
vi.mock("@/lib/training/listService",()=>({fetchAvailableDictionarySourcesStrict:(...args:unknown[])=>readableSources(...args),fetchAvailableLearningLanguages:vi.fn()}));
afterEach(()=>{vi.unstubAllEnvs();});

vi.mock("@/lib/platform/platformV2LibraryClient", () => ({
  readPlatformV2LibraryCounts: async (...args: unknown[]) => ({totalGroups:await countLibraryGroups(...args)}),
  fetchPlatformV2LibraryGroupPage: (...args: unknown[]) =>
    fetchGroupPage(...args),
}));

vi.mock("@/components/training/library-v2/LibraryWordDetail", () => ({
  LibraryWordDetail: ({
    initialGroup,
    viewport,
    onListsUpdated,
    onArchived,
  }: {
    initialGroup?: PlatformHeadwordGroupV2;
    viewport?: string;
    onListsUpdated?: () => Promise<void> | void;
    onArchived?: (entryId: string) => void;
  }) => (
      <div>
        <div
          data-testid={`library-detail-${viewport ?? "all"}`}
          data-group-id={initialGroup?.headwordGroupId}
          data-entry-count={initialGroup?.entries.length}
        />
        {onArchived ? <button onClick={() => onArchived(initialGroup?.entries[0]?.kind === "sense-card" ? initialGroup.entries[0].entryId : "entry")}>Simulate archived entry</button> : null}
        {onListsUpdated ? <button type="button" onClick={() => void onListsUpdated()}>
          Simulate saved collection membership
        </button> : null}
      </div>
  ),
}));

vi.mock("@/lib/trainingService", () => ({
  createUserDictionaryEntry: vi.fn(),
  fetchAvailableDictionarySources: vi.fn().mockResolvedValue([
    {
      id: "dictionary-example",
      languageCode: "nl",
      name: "Example Dictionary",
      slug: "example",
      kind: "curated",
      isEditable: false,
      entryCount: 10,
    },
  ]),
  fetchAvailableLearningLanguages: vi.fn().mockResolvedValue([
    {
      code: "nl",
      label: "Nederlands",
      dictionaryCount: 1,
      curatedListCount: 0,
      userListCount: 0,
      hasTrainingEligibleLists: true,
    },
  ]),
  fetchDictionaryEntryById: vi.fn().mockResolvedValue(null),
  fetchWordsForList: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  searchDictionaryGroups: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  searchWordEntries: vi.fn().mockResolvedValue({ items: [], total: 0 }),
}));

const sense = (entryId: string, partOfSpeech: string) => ({
  kind: "sense-card" as const,
  entryId,
  meaningOrdinal: 1,
  partOfSpeech: {
    termId: `pos:${partOfSpeech}`,
    messageKey: `pos.${partOfSpeech}`,
    sourceValue: partOfSpeech,
  },
  card: null,
  contentRevision: `revision-${entryId}`,
  reportContentRevision: null,
  summaryContentNodeId: `definition-${entryId}`,
  contentNodes: [
    {
      contentNodeId: `definition-${entryId}`,
      parentContentNodeId: null,
      kind: "definition" as const,
      order: 0,
      text: `definition ${entryId}`,
      sourceTextFingerprint: `fingerprint-${entryId}`,
      translations: [],
    },
  ],
  translation: null,
  capabilities: [],
});

const goedGroup = (
  headwordGroupId: string,
  dictionaryId: string,
  displayName: string,
  entries: ReturnType<typeof sense>[],
  homographNumber?: number,
): PlatformHeadwordGroupV2 => ({
  headwordGroupId,
  dictionary: {
    dictionaryId,
    sourceLanguageCode: "nl",
    displayName,
    messageKey: `dictionary.${dictionaryId}`,
  },
  header: { text: "goed", ...(homographNumber ? { homographNumber } : {}) },
  senseCount: entries.length,
  entryCount: entries.length,
  indicators: [],
  entries,
});

const firstGroup = goedGroup(
  "group-goed-main",
  "dictionary-example",
  "Example Dictionary",
  [sense("entry-goed-bn", "bn"), sense("entry-goed-bw", "bw")],
);
const homographGroup = goedGroup(
  "group-goed-homograph",
  "dictionary-example",
  "Example Dictionary",
  [sense("entry-goed-zn", "zn")],
  2,
);
const dictionaryGroup = goedGroup(
  "group-goed-user-dictionary",
  "dictionary-user",
  "Mijn woordenboek",
  [sense("entry-goed-user", "bn")],
);
const nextPageGroup = goedGroup(
  "group-goed-next-page",
  "dictionary-other",
  "Ander woordenboek",
  [sense("entry-goed-next", "bn")],
);

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
};

function Harness({preload=false,open=true,initial = {},locale="nl",translationLang="en",collection=false,unavailableSourceCount=0,reloadLists=async()=>{},notifyListsUpdated=()=>{},sourceRead,onTrainSelection}: {preload?:boolean;open?:boolean;collection?:boolean;unavailableSourceCount?:number;initial?: Partial<DictionarySearchTabState>;locale?: "en"|"nl"|"ru";translationLang?:string|null;reloadLists?:()=>Promise<void>;notifyListsUpdated?:()=>void;onTrainSelection?:React.ComponentProps<typeof DictionarySearchTab>['onTrainSelection'];sourceRead?:React.ComponentProps<typeof DictionarySearchTab>['collectionSourceRead']} = {}) {
  const [state, setState] = React.useState<DictionarySearchTabState>(() => ({
    ...createDictionarySearchTabState(),
    query: "goed",
    languageCode: "nl",
    ...initial,
  }));
  return (
    <DictionarySearchTab
      open={open}
      preload={preload}
      userId="user-1"
      language="nl"
      translationLang={translationLang}
      interfaceLanguage={locale}
      userLists={[]}
      onTrainSelection={onTrainSelection}
      collectionSourceRead={sourceRead}
      viewedListId={collection ? "owned-list" : null}
      viewedList={collection ? {id:"owned-list",name:"My collection",type:"user",language_code:"nl",unavailable_source_count:unavailableSourceCount} : null}
      viewedListName="Example Dictionary"
      reloadLists={reloadLists}
      notifyListsUpdated={notifyListsUpdated}
      searchState={state}
      onSearchStateChange={setState}
    />
  );
}

describe("DictionarySearchTab Headword Group results", () => {
  beforeEach(() => {

    fetchGroupPage.mockReset();
    fetchGroupPage
      .mockResolvedValueOnce({
        groups: [firstGroup, { ...firstGroup }, homographGroup, dictionaryGroup],
        selectedTierComplete: true,
        nextGroupCursor: "cursor-page-2",
      })
      .mockResolvedValueOnce({
        groups: [nextPageGroup],
        selectedTierComplete: true,
        nextGroupCursor: null,
      });
  });

  test.each([["nl", "ru", "ru"], ["en", "nl", "en"], ["nl", null, null]])(
    "search resolves %s + %s against the dictionary independently of the interface",
    async (primary, secondary, expected) => {
      render(<CardTranslationLanguagesProvider primary={primary} secondary={secondary}>
        <Harness locale="en" translationLang={primary}/>
      </CardTranslationLanguagesProvider>);
      await waitFor(() => expect(fetchGroupPage).toHaveBeenCalledWith(expect.objectContaining({
        contentLanguageCode: "nl", translationTargetLanguageCode: expected,
      })));
    },
  );

  test("shows the recorded source labels beside the saved imported meaning", async () => {
    render(<Harness locale="en" initial={{detailSelection:{entryId:"saved-id",headword:"fiets",contentLanguageCode:"nl",
      importedCollection:{id:"collection",name:"Lesson",labelIds:["video-id","subtitle-id"],labelNames:["video","subtitles"]}}}} />);
    expect(await screen.findByText("Labels · video · subtitles")).toBeVisible();
    expect(screen.getByText(/fiets · Saved/i)).toBeVisible();
    expect(screen.getByRole("button", {name:/Lesson/})).toBeVisible();
  });

  test.each(["click", "Escape"])("closing a save receipt with %s restores focus to its next draft", async method => {
    const key = '2000nl.personal-card-drafts.v1.["user-1","nl"]';
    const draft = {word:"goed plein", definition:"Een open ruimte.", sessionKey:"next", partOfSpeech:null,
      importCollection:{importId:"batch",itemKey:"plein",source:"text",name:"Lesson"}};
    const original = sessionStorage.getItem(key);
    sessionStorage.setItem(key,JSON.stringify([{...draft,sessionKey:"manual",word:"goed manual",importCollection:undefined},draft]));
    try {
      render(<Harness locale="en" initial={{mobileDetailOpen:true,
        detailSelection:{entryId:"saved-id",headword:"fiets",contentLanguageCode:"nl",importBatchId:"batch",
          importedCollection:{id:"collection",name:"Lesson",labelIds:["text-id"],labelNames:["text"]}}}} />);
      const close = await screen.findByRole("button",{name:"Close card"});
      const next = await screen.findByRole("button",{name:/goed plein/});
      if (method === "click") fireEvent.click(close);
      else fireEvent.keyDown(close,{key:"Escape"});
      expect(close).not.toBeInTheDocument();
      expect(next).toHaveFocus();
      fireEvent.click(next);
      expect(await screen.findByRole("button",{name:"Save meaning"})).toBeVisible();
    } finally {
      if (original === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, original);
    }
  });

  test("desktop shows one goed row per headwordGroupId and paginates by opaque group cursor", async () => {
    render(<Harness />);

    expect(await screen.findAllByTestId("library-headword-group-row")).toHaveLength(3);
    expect(screen.getByTestId("library-headword-group-group-goed-main")).toHaveTextContent("bijwoord");
    expect(screen.getByTestId("library-headword-group-group-goed-main")).toHaveTextContent("Example Dictionary");
    expect(screen.getByTestId("library-headword-group-group-goed-main")).toHaveTextContent("2 betekenissen");
    expect(screen.getByTestId("library-headword-group-group-goed-homograph")).toHaveTextContent("zelfstandig naamwoord");
    expect(screen.getByTestId("library-headword-group-group-goed-homograph")).toHaveTextContent("Example Dictionary");
    expect(screen.getByTestId("library-headword-group-group-goed-homograph")).toHaveTextContent("1 betekenis");
    expect(screen.getByTestId("library-headword-group-group-goed-user-dictionary")).toHaveTextContent(
      "Mijn woordenboek",
    );

    const pagination = screen.getByTestId("library-group-pagination");
    fireEvent.click(within(pagination).getByRole("button", { name: "Volgende" }));

    expect(await screen.findByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();
    expect(fetchGroupPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "cursor-page-2", query: "goed" }),
    );
  });

  test("a membership save refreshes search only when the active list filter depends on it", async () => {
    fetchGroupPage.mockReset().mockResolvedValue({
      groups: [firstGroup],
      selectedTierComplete: true,
      nextGroupCursor: null,
    });
    const reloadLists = vi.fn().mockResolvedValue(undefined);
    const notifyListsUpdated = vi.fn();
    render(
      <Harness reloadLists={reloadLists} notifyListsUpdated={notifyListsUpdated} />,
    );

    const result = await screen.findByTestId(
      "library-headword-group-group-goed-main",
    );
    fireEvent.click(result);
    expect(await screen.findByTestId("library-detail-desktop")).toBeInTheDocument();
    const searchCallsBeforeMembershipSave = fetchGroupPage.mock.calls.length;

    fireEvent.click(
      within(screen.getByTestId("library-detail-desktop").parentElement!).getByRole(
        "button",
        { name: "Simulate saved collection membership" },
      ),
    );

    await waitFor(() => expect(reloadLists).toHaveBeenCalledOnce());
    expect(notifyListsUpdated).toHaveBeenCalledOnce();
    expect(fetchGroupPage).toHaveBeenCalledTimes(searchCallsBeforeMembershipSave);
  });

  test("mobile selection opens the complete server group instead of one meaning", async () => {
    render(<Harness />);

    const row = await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(row);

    const mobileDetail = await screen.findByTestId("library-detail-mobile");
    await waitFor(() => expect(mobileDetail).toHaveAttribute("data-group-id", "group-goed-main"));
    expect(mobileDetail).toHaveAttribute("data-entry-count", "2");
  });

  test.each([
    ["HTTP 403", new Error("lookup_http_403"), "tijdelijk niet beschikbaar"],
    ["HTTP 503", new Error("lookup_http_503"), "tijdelijk niet beschikbaar"],
    ["contract mismatch", new Error("contract-mismatch"), "tijdelijk niet beschikbaar"],
    ["timeout", new Error("platform_request_timeout"), "duurde te lang"],
  ])("shows a retryable Library error for %s", async (_label, error, message) => {
    fetchGroupPage.mockReset();
    fetchGroupPage
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({
        groups: [firstGroup],
        selectedTierComplete: true,
        nextGroupCursor: null,
      });

    render(<Harness />);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    fireEvent.click(screen.getByRole("button", { name: "Opnieuw proberen" }));
    expect(await screen.findByTestId("library-headword-group-group-goed-main")).toBeInTheDocument();
  });

  test("ignores a caller abort without presenting a failure", async () => {
    fetchGroupPage.mockReset();
    fetchGroupPage.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));

    render(<Harness />);

    await waitFor(() => expect(fetchGroupPage).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

test("does not let a stale rejection replace newer successful results", async () => {
    fetchGroupPage.mockReset();
    const oldSearch = deferred<never>();
    fetchGroupPage
      .mockReturnValueOnce(oldSearch.promise)
      .mockResolvedValueOnce({
        groups: [nextPageGroup],
        selectedTierComplete: true,
        nextGroupCursor: null,
      });

    render(<Harness />);
    fireEvent.change(screen.getByRole("textbox",{name:"Woorden zoeken"}), {
      target: { value: "gracht" },
    });

    expect(await screen.findByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();
    oldSearch.reject(new Error("lookup_http_503"));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});

test("a grouped response arriving during query debounce cannot replace current results", async () => {
  const oldRead = deferred<unknown>();
  const newRead = deferred<unknown>();
  fetchGroupPage.mockReset().mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);
  render(<Harness />);
  await waitFor(() => expect(fetchGroupPage).toHaveBeenCalledTimes(1));

  vi.useFakeTimers();
  try {
    fireEvent.change(screen.getByRole("textbox", { name: "Woorden zoeken" }), {
      target: { value: "gracht" },
    });
    await act(async () => {
      oldRead.resolve({ groups: [firstGroup], selectedTierComplete: true, nextGroupCursor: null });
    });
    expect(screen.queryByTestId("library-headword-group-group-goed-main")).not.toBeInTheDocument();
    expect(fetchGroupPage).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(fetchGroupPage).toHaveBeenCalledTimes(2);
    expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({ query: "gracht" }));
    await act(async () => {
      newRead.resolve({ groups: [nextPageGroup], selectedTierComplete: true, nextGroupCursor: null });
    });
    expect(screen.getByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

  test("debounces typing into one lookup and aborts the superseded one", async () => {
    fetchGroupPage.mockReset();
    fetchGroupPage.mockResolvedValue({
      groups: [nextPageGroup],
      selectedTierComplete: true,
      nextGroupCursor: null,
    });

    render(<Harness />);
    await waitFor(() => expect(fetchGroupPage).toHaveBeenCalledTimes(1));
    const initialSignal = fetchGroupPage.mock.calls[0][0].signal as AbortSignal;
    const input = screen.getByRole("textbox", { name: "Woorden zoeken" });
    for (const value of ["h", "hu", "hui", "huis"]) {
      fireEvent.change(input, { target: { value } });
    }

    await waitFor(() => expect(fetchGroupPage).toHaveBeenCalledTimes(2));
    expect(fetchGroupPage.mock.calls[1][0]).toMatchObject({ query: "huis" });
    expect(initialSignal.aborted).toBe(true);
  });
});

const scopeA="8746de41-779a-444d-be38-287efc416d8f",scopeB="8746de41-779a-444d-be38-287efc416d8a";
const materialRepository=(paused=false)=>({
 load:async()=>({revision:1,document:{schemaVersion:1 as const,learningLanguages:[{code:"nl",paused},{code:"en",paused:false}],disabledDictionaryIds:[scopeA]}}),
 save:vi.fn(),languages:async()=>["nl","en"].map(code=>({code,label:code,dictionaryCount:2,curatedListCount:0,userListCount:0,hasTrainingEligibleLists:true})),
});
const source=(id:string,name:string)=>({id,name,languageCode:"nl",slug:name,kind:"curated",isEditable:false,entryCount:10});

test('empty Library renders 25 admitted rows before the remaining 25 and fences the next page',async()=>{
 const {AccountMaterialProvider}=await import('@/components/practice/material/AccountMaterialProvider');
 readableSources.mockReset().mockResolvedValue([source(scopeB,'Enabled B')]);
 const groups=Array.from({length:50},(_,i)=>goedGroup(`partial-${i}`,scopeB,'Enabled B',[sense(`partial-entry-${i}`,'zn')]));
 const ids=groups.map(group=>group.entries[0].kind==='sense-card'?group.entries[0].entryId:'');
 const finish=deferred<unknown>();
 fetchGroupPage.mockReset().mockImplementationOnce(input=>{
  input.onPartial({groups:groups.slice(0,25),selectedTierComplete:false,nextGroupCursor:'middle',librarySearch:{totalGroups:75,totalMeanings:75,matchingEntryIds:ids.slice(0,25)}});
  return finish.promise;
 });
 render(<AccountMaterialProvider userId='user-1' repository={materialRepository()}><Harness initial={{query:''}}/></AccountMaterialProvider>);
 await waitFor(()=>expect(screen.getAllByTestId('library-headword-group-row')).toHaveLength(25));
 const pagination=await screen.findByTestId('library-group-pagination');
 expect(within(pagination).getByRole('button',{name:'Volgende'})).toBeDisabled();
 await act(async()=>finish.resolve({groups,selectedTierComplete:true,nextGroupCursor:'next-page',librarySearch:{totalGroups:75,totalMeanings:75,matchingEntryIds:ids}}));
 await waitFor(()=>expect(screen.getAllByTestId('library-headword-group-row')).toHaveLength(50));
 expect(within(pagination).getByRole('button',{name:'Volgende'})).toBeEnabled();
});

test.each(["manual dialog", "whole filter menu"] as const)(
  "failed browse continuation clears the %s and its selection before retry",
  async mode => {
    const {AccountMaterialProvider} = await import("@/components/practice/material/AccountMaterialProvider");
    readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
    const continuation = deferred<unknown>();
    const page = {
      groups: [firstGroup], selectedTierComplete: false, nextGroupCursor: "middle",
      librarySearch: {totalGroups: 2, totalMeanings: 3, matchingEntryIds: ["entry-goed-bn"]},
    };
    fetchGroupPage.mockReset().mockImplementationOnce(input => {
      input.onPartial(page);
      return continuation.promise;
    }).mockResolvedValueOnce({...page, groups: [firstGroup, nextPageGroup], selectedTierComplete: true, nextGroupCursor: null});
    render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}>
      <Harness locale="en" initial={{query: ""}}/>
    </AccountMaterialProvider>);

    const row = await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(screen.getByRole("button", {name: "2 articles"}));
    if (mode === "manual dialog") {
      fireEvent.click(screen.getByRole("menuitem", {name: "Select articles"}));
      fireEvent.click(row);
      fireEvent.click(screen.getByRole("button", {name: "Selected: 1"}));
      fireEvent.click(screen.getByRole("menuitem", {name: "Add to collection"}));
      expect(screen.getByRole("dialog", {name: "Choose a collection"})).toBeVisible();
    } else {
      fireEvent.click(screen.getByRole("menuitem", {name: "Select all in this filter (2)"}));
      fireEvent.click(screen.getByRole("button", {name: "All: 2"}));
      expect(screen.getByRole("menuitem", {name: "Add to collection"})).toBeEnabled();
    }

    await act(async () => continuation.reject(new Error("auth_account_changed")));
    expect(screen.queryByTestId("library-headword-group-group-goed-main")).toBeNull();
    expect(screen.queryByRole("dialog", {name: "Choose a collection"})).toBeNull();
    expect(screen.queryByRole("menuitem", {name: "Add to collection"})).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: "Try again"}));
    await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(screen.getByRole("button", {name: "2 articles"}));
    expect(screen.getByRole("menuitem", {name: "Select articles"})).toBeVisible();
  },
);

describe("category article access", () => {
  afterEach(() => {
    for (const method of [categorySearch.readDictionaryCategory, categorySearch.readMoreDictionaryContext, categorySearch.hydrateDictionaryWordResults]) {
      if (vi.isMockFunction(method)) method.mockRestore();
    }
  });

  async function renderCategory(collection = false) {
    const {AccountMaterialProvider} = await import("@/components/practice/material/AccountMaterialProvider");
    const page = {
      id: "headwords" as const, total: 2, wordGroupCount: 2,
      page: {hasMore: true, nextCursor: "continue"},
      items: [{headwordGroupId: firstGroup.headwordGroupId, entry: {id: "entry-goed-bn", headword: "goed"}}],
    };
    const read = vi.spyOn(categorySearch, "readDictionaryCategory").mockImplementation(async (_scope, _id, publish) => {
      publish(page, true);
      return page;
    });
    vi.spyOn(categorySearch, "hydrateDictionaryWordResults").mockImplementation(async (_scope, hits) =>
      hits.length ? buildLibraryHeadwordGroupResults([firstGroup]) : []);
    readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
    const repo = materialRepository();
    const tab = (open: boolean, status: "ready" | "unavailable" = "ready") => <AccountMaterialProvider userId="user-1" repository={repo}>
      <Harness locale="en" open={open} onTrainSelection={vi.fn()}
        initial={collection ? {applyListFilter: true, collectionId: "received-list", collectionOwnership: "received"} : {}}
        sourceRead={collection ? {collectionId: "received-list", type: "user", status, onRetry: vi.fn()} : undefined}/>
    </AccountMaterialProvider>;
    const view = render(tab(true));
    const row = await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(row);
    expect(screen.getByTestId("library-detail-mobile")).toBeInTheDocument();
    expect(screen.getByTestId("library-detail-desktop")).toBeInTheDocument();
    return {page, read, row, view, tab};
  }

  test.each(["dialog", "menu"] as const)("access loss closes parent article details and bulk %s", async surface => {
    const {row, view} = await renderCategory();
    const pending = deferred<never>();
    vi.spyOn(categorySearch, "readMoreDictionaryContext").mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole("button", {name: "More 25"}));
    fireEvent.click(screen.getByRole("button", {name: "2 articles · 2 meanings"}));
    if (surface === "dialog") {
      fireEvent.click(screen.getByRole("menuitem", {name: "Select articles"}));
      fireEvent.click(row);
      fireEvent.click(screen.getByRole("button", {name: "Selected: 1"}));
      fireEvent.click(screen.getByRole("menuitem", {name: "Add to collection"}));
      expect(screen.getByRole("dialog", {name: "Choose a collection"})).toBeVisible();
    } else {
      fireEvent.click(screen.getByRole("menuitem", {name: "Select all in this filter (2)"}));
      fireEvent.click(screen.getByRole("button", {name: "All: 2"}));
      expect(screen.getByRole("menuitem", {name: "Add to collection"})).toBeEnabled();
    }
    await act(async () => pending.reject(new Error(surface === "dialog" ? "auth_account_changed" : "material_not_accessible")));
    await screen.findByRole("alert");
    expect(screen.queryByTestId("library-detail-desktop")).toBeNull();
    expect(screen.queryByTestId("library-detail-mobile")).toBeNull();
    expect(screen.queryByRole("dialog", {name: "Choose a collection"})).toBeNull();
    expect(screen.queryByRole("menuitem", {name: "Add to collection"})).toBeNull();
    expect(view.container.querySelector("[data-count-detail]")?.closest("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: "Retry"}));
    await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(await screen.findByRole("button", {name: "2 articles · 2 meanings"}));
    expect(screen.getByRole("menuitem", {name: "Select articles"})).toBeVisible();
    expect(screen.queryByTestId("library-detail-mobile")).toBeNull();
  });

  test("an unavailable collection clears selected category details even when its result component is unmounted", async () => {
    const {row, view, tab} = await renderCategory(true);
    fireEvent.click(screen.getByRole("button", {name: "2 articles · 2 meanings"}));
    fireEvent.click(screen.getByRole("menuitem", {name: "Select articles"}));
    fireEvent.click(row);
    fireEvent.click(screen.getByRole("button", {name: "Selected: 1"}));
    fireEvent.click(screen.getByRole("menuitem", {name: "Add to collection"}));
    expect(screen.getByRole("dialog", {name: "Choose a collection"})).toBeVisible();

    view.rerender(tab(true, "unavailable"));
    expect(screen.queryByTestId("library-detail-desktop")).toBeNull();
    expect(screen.queryByTestId("library-detail-mobile")).toBeNull();
    view.rerender(tab(true));
    await screen.findByTestId("library-headword-group-group-goed-main");
    expect(screen.queryByRole("dialog", {name: "Choose a collection"})).toBeNull();
    fireEvent.click(await screen.findByRole("button", {name: "2 articles · 2 meanings"}));
    expect(screen.getByRole("menuitem", {name: "Select articles"})).toBeVisible();
  });

  test("return clears prior details before a fresh read and keeps them closed for empty results", async () => {
    const {page, read, view, tab} = await renderCategory();
    const empty = {...page, items: [], total: 0, wordGroupCount: 0, page: {hasMore: false, nextCursor: null}};
    read.mockImplementationOnce(async (_scope, _id, publish) => { publish(empty, true); return empty; });
    view.rerender(tab(false));
    view.rerender(tab(true));
    expect(screen.queryByTestId("library-detail-desktop")).toBeNull();
    expect(screen.queryByTestId("library-detail-mobile")).toBeNull();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", {name: "0 articles · 0 meanings"})).toBeVisible());
    expect(screen.queryByTestId("library-headword-group-group-goed-main")).toBeNull();
    expect(screen.queryByTestId("library-detail-desktop")).toBeNull();
    expect(screen.queryByTestId("library-detail-mobile")).toBeNull();
  });
});

function openScopeFilters(label: string | RegExp) {
  fireEvent.click(screen.getByTitle(label));
  fireEvent.click(screen.getByRole("menuitem", {name: label}));
}

test("search filters exclude disabled material and changing source starts at the first scoped page",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([source(scopeA,"Disabled A"),source(scopeB,"Enabled B")]);
 const group=goedGroup("enabled-b",scopeB,"Enabled B",[sense("entry-b","zn")]);
 fetchGroupPage.mockReset().mockResolvedValue({groups:[group],selectedTierComplete:true,nextGroupCursor:"next-scoped"});
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness initial={{query:""}}/></AccountMaterialProvider>);
 await screen.findByTestId("library-headword-group-enabled-b");
 const {getUiMessages}=await import("@/lib/uiMessages");const labels=getUiMessages("nl");
 openScopeFilters(labels.library.filters);
 fireEvent.click(screen.getByRole("button",{name:new RegExp(`^${labels.builder.source}`)}));
 expect(await screen.findByRole("button",{name:"Enabled B"})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"Disabled A"})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Enabled B"}));
 fireEvent.click(screen.getByRole("button",{name:labels.library.showResults}));
 expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({libraryScope:{dictionaryIds:[scopeB],filters:{parts:[],article:null}},cursor:null}));
 // Group rows can render before the completed search marks pagination ready.
 // Await the control under test rather than assuming the first row implies it.
 const pagination=await screen.findByTestId("library-group-pagination");
 const next=within(pagination).getByRole("button",{name:"Volgende"});
 await waitFor(()=>expect(next).toBeEnabled());
 fireEvent.click(next);
 await waitFor(()=>expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({cursor:"next-scoped"})));
 openScopeFilters(labels.library.filters);
 if (!screen.queryByRole("button",{name:"Alle woordenboeken"})) {
   fireEvent.click(screen.getByRole("button",{name:new RegExp(`^${labels.builder.source}`)}));
 }
 fireEvent.click(await screen.findByRole("button",{name:"Alle woordenboeken"}));
 fireEvent.click(screen.getByRole("button",{name:labels.library.showResults}));
 await waitFor(()=>expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({libraryScope:{dictionaryIds:null,filters:{parts:[],article:null}},cursor:null})));
 expect(screen.getByTestId("library-headword-group-enabled-b")).toBeInTheDocument();
});

test("a server cursor invalidated by another device restarts scoped search once",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
 fetchGroupPage.mockReset().mockRejectedValueOnce(Object.assign(new Error("invalid-cursor"),{name:"PlatformV2LibraryLookupError",kind:"invalid-cursor"})).mockResolvedValue({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null});
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness initial={{query:"",page:2,groupPageCursors:[null,"stale"],groupScopeKey:JSON.stringify(["user-1",1,"nl",null,"",null,{parts:[],article:null}])}}/></AccountMaterialProvider>);
 await screen.findByTestId("library-headword-group-group-goed-main");
 expect(fetchGroupPage.mock.calls[0][0].cursor).toBe("stale");
 expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({cursor:null}));
 expect(fetchGroupPage).toHaveBeenCalledTimes(2);
 expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("Library picks an active local search language without changing the training scope",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([]);
 fetchGroupPage.mockReset().mockResolvedValue({groups:[],selectedTierComplete:true,nextGroupCursor:null});
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository(true)}><Harness initial={{query:""}}/></AccountMaterialProvider>);
 await waitFor(()=>expect(fetchGroupPage).toHaveBeenCalled());
 const {getUiMessages}=await import("@/lib/uiMessages");
 openScopeFilters(getUiMessages("nl").library.filters);
 expect(fetchGroupPage.mock.calls.every(call=>call[0].contentLanguageCode==="en")).toBe(true);
 expect(fetchGroupPage.mock.calls.every(call=>call[0].contentLanguageCode==="en")).toBe(true);
});


test("approved Library copy and grouped rows follow interface locale without changing entry selection",async()=>{
 fetchGroupPage.mockResolvedValue({groups:[homographGroup],nextGroupCursor:null});
 const view=render(<Harness locale="en"/>);
 const row=await screen.findByTestId("library-headword-group-group-goed-homograph");
 expect(row).toHaveTextContent("noun");expect(row).toHaveTextContent("1 meaning");
 expect(screen.getByRole("textbox",{name:"Search words"})).toHaveValue("goed");
 view.rerender(<Harness locale="ru"/>);
 expect(screen.getByRole("textbox",{name:"Поиск слов"})).toHaveValue("goed");
 expect(await screen.findByTestId("library-headword-group-group-goed-homograph")).toHaveTextContent("существительное");
 expect(row).toHaveTextContent("1 значение");expect(row).toHaveAttribute("aria-pressed","true");
 expect(screen.queryByRole("button",{name:"Добавить запись"})).not.toBeInTheDocument();
 expect(screen.getByRole("button",{name:"Далее"})).toBeDisabled();
});

test("approved chips panel excludes disabled sources, cancels drafts and applies filters on the first page",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 const {getUiMessages}=await import("@/lib/uiMessages");const copy=getUiMessages("nl");
 readableSources.mockReset().mockResolvedValue([source(scopeA,"Disabled A"),source(scopeB,"Enabled B")]);
 const group=goedGroup("enabled-b",scopeB,"Enabled B",[sense("entry-b","zn")]);
 fetchGroupPage.mockReset().mockResolvedValue({groups:[group],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:1,matchingEntryIds:["entry-b"]}});
 const repository=materialRepository();render(<AccountMaterialProvider userId="user-1" repository={repository}><Harness initial={{query:""}}/></AccountMaterialProvider>);
 await screen.findByTestId("library-headword-group-enabled-b");
 const pageReads=()=>fetchGroupPage.mock.calls.filter(call=>"cursor" in call[0]);
 expect(pageReads()).toHaveLength(1);
 openScopeFilters(/zoekfilters|search filters/i);
 let panel=within(screen.getByRole("dialog"));
 fireEvent.click(panel.getByRole("button",{name:new RegExp(`^${copy.builder.source}`)}));
 await panel.findByRole("button",{name:"Enabled B"});expect(panel.queryByRole("button",{name:"Disabled A"})).not.toBeInTheDocument();
 fireEvent.click(panel.getByRole("button",{name:"Enabled B"}));
 fireEvent.click(panel.getByRole("button",{name:copy.builder.cancel}));
 expect(pageReads()).toHaveLength(1); // Cancel must not submit the selected draft source.
 expect(pageReads()[0][0].libraryScope.dictionaryIds).toBeNull();
 openScopeFilters(/zoekfilters|search filters/i);
 panel=within(screen.getByRole("dialog"));
 fireEvent.click(panel.getByRole("button",{name:new RegExp(`^${copy.builder.partOfSpeech}`)}));
 fireEvent.click(panel.getByRole("button",{name:copy.builder.parts.Nouns}));
 await waitFor(()=>expect(panel.getByRole("button",{name:copy.library.showResults})).toBeEnabled());
 fireEvent.click(panel.getByRole("button",{name:copy.library.showResults}));
 await waitFor(()=>expect(fetchGroupPage.mock.calls.filter(call=>"cursor" in call[0]).at(-1)?.[0]).toMatchObject({cursor:null,libraryScope:{dictionaryIds:null,filters:{parts:["noun"],article:null}}}));
 expect(pageReads()).toHaveLength(2);
 expect(repository.save).not.toHaveBeenCalled();
 expect(screen.getByTestId("library-headword-group-enabled-b")).toBeInTheDocument();

});

// This independent same-scope command regression has its own setup. Keeping it
// separate from source selection avoids three modal lifecycles sharing one CI budget.
test("reapplying approved filters starts a first-page read even when the scope is unchanged",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 const {getUiMessages}=await import("@/lib/uiMessages");const copy=getUiMessages("nl");
 readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
 const group=goedGroup("enabled-b",scopeB,"Enabled B",[sense("entry-b","zn")]);
 fetchGroupPage.mockReset().mockResolvedValue({groups:[group],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:1,matchingEntryIds:["entry-b"]}});
 const repository=materialRepository();
 render(<AccountMaterialProvider userId="user-1" repository={repository}><Harness initial={{query:"",entryFilters:{parts:["noun"],article:null}}}/></AccountMaterialProvider>);
 await screen.findByTestId("library-headword-group-enabled-b");
 const pageReads=()=>fetchGroupPage.mock.calls.filter(call=>"cursor" in call[0]);
 expect(pageReads()).toHaveLength(1);
 openScopeFilters(/zoekfilters|search filters/i);
 const panel=within(screen.getByRole("dialog"));
 await waitFor(()=>expect(panel.getByRole("button",{name:copy.library.showResults})).toBeEnabled());
 fireEvent.click(panel.getByRole("button",{name:copy.library.showResults}));
 await waitFor(()=>expect(pageReads()).toHaveLength(2));
 expect(pageReads()[1][0]).toMatchObject({cursor:null,libraryScope:{dictionaryIds:null,filters:{parts:["noun"],article:null}}});
 expect(await screen.findByTestId("library-headword-group-enabled-b")).toBeInTheDocument();
 expect(repository.save).not.toHaveBeenCalled();
});

test("reapplying the same filters supersedes an in-flight lookup", async () => {
  const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  const { getUiMessages } = await import("@/lib/uiMessages");
  const copy = getUiMessages("nl");
  const oldRead = deferred<unknown>();
  const refreshedRead = deferred<unknown>();
  readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
  let pageReadCount = 0;
  fetchGroupPage.mockReset().mockImplementation(request => {
    return ++pageReadCount === 1 ? oldRead.promise : refreshedRead.promise;
  });
  const pageReads = () => fetchGroupPage.mock.calls.filter(([request]) => "cursor" in request);
  const state = {
    ...createDictionarySearchTabState(),
    query: "",
    languageCode: "nl",
    entryFilters: { parts: ["noun" as const], article: null },
  };

  render(
    <AccountMaterialProvider userId="user-1" repository={materialRepository()}>
      <Harness initial={state} />
    </AccountMaterialProvider>,
  );
  await waitFor(() => expect(pageReads()).toHaveLength(1));
  const initialSignal = pageReads()[0][0].signal as AbortSignal;

  openScopeFilters(copy.library.filters);
  await waitFor(() => expect(countLibraryGroups).toHaveBeenCalledOnce());
  expect(countLibraryGroups.mock.calls[0][0]).toMatchObject({
    query: "", libraryScope: { dictionaryIds: null, filters: { parts: ["noun"], article: null } },
  });
  expect(pageReads()).toHaveLength(1);
  expect(initialSignal.aborted).toBe(false);
  await waitFor(() => expect(screen.getByRole("button", { name: copy.library.showResults })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: copy.library.showResults }));
  await waitFor(() => expect(pageReads()).toHaveLength(2));
  expect(initialSignal.aborted).toBe(true);

  await act(async () => {
    refreshedRead.resolve({
      groups: [nextPageGroup],
      selectedTierComplete: true,
      nextGroupCursor: null,
    });
  });
  expect(await screen.findByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();

  await act(async () => {
    oldRead.resolve({
      groups: [firstGroup],
      selectedTierComplete: true,
      nextGroupCursor: null,
    });
  });
  expect(screen.getByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();
  expect(screen.queryByTestId("library-headword-group-group-goed-main")).not.toBeInTheDocument();
});

beforeEach(()=>{
  countLibraryGroups.mockReset().mockResolvedValue(0);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {configurable:true,value:function(this:HTMLDialogElement){this.setAttribute("open","");}});
  Object.defineProperty(HTMLDialogElement.prototype, "close", {configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute("open");}});
});


test("owned collection entries use shared Library rows while retaining entry selection", async () => {
  const service = await import("@/lib/trainingService");
  vi.mocked(service.fetchWordsForList).mockResolvedValueOnce({items:[{id:"owned-entry",headword:"huis",gender:"het",language_code:"nl",dictionary_name:"Personal",part_of_speech:"zn",raw:{meanings:[{definition:"een gebouw"}]}}],total:1});
  render(<Harness locale="en" collection initial={{applyListFilter:true}} />);
  const row = await screen.findByRole("button", {name:/het huis/});
  expect(row).toHaveTextContent("1 meaning");
  expect(row).toHaveTextContent("een gebouw");
  fireEvent.click(row);
  await waitFor(() => expect(service.fetchDictionaryEntryById).toHaveBeenCalledWith("owned-entry","user-1"));
  expect(service.fetchWordsForList).toHaveBeenCalledWith("owned-list","user",expect.objectContaining({query:"goed",page:1}));
});

test("collection results receive the same POS/article predicate as preview", async()=>{
 const service=await import("@/lib/trainingService");
 render(<Harness locale="en" collection initial={{applyListFilter:true,entryFilters:{parts:["noun","verb"],article:"de"}}} />);
 await waitFor(()=>expect(service.fetchWordsForList).toHaveBeenCalledWith("owned-list","user",expect.objectContaining({languageCode:"nl",entryFilters:{parts:["noun","verb"],article:"de"}})));
});

test('failed received metadata preserves user scope and offers an explicit retry',async()=>{
 const service=await import('@/lib/trainingService'),retry=vi.fn();
 render(<Harness locale="en" initial={{applyListFilter:true,collectionId:'received-list'}} sourceRead={{collectionId:'received-list',type:'user',status:'error',onRetry:retry}}/>);
 await waitFor(()=>expect(service.fetchWordsForList).toHaveBeenCalledWith('received-list','user',expect.anything()));
 expect(screen.getByRole('alert')).toHaveTextContent('Could not load collection details.');
 fireEvent.click(within(screen.getByRole('alert')).getByRole('button',{name:'Retry'}));expect(retry).toHaveBeenCalledOnce();
 expect(screen.queryByText('No sources')).not.toBeInTheDocument();
});

test("a viewed-collection membership save refreshes the result membership", async () => {
  const service = await import("@/lib/trainingService");
  const entry = {
    id: "owned-entry",
    headword: "huis",
    gender: "het",
    language_code: "nl",
    dictionary_name: "Personal",
    part_of_speech: "zn",
    raw: { meanings: [{ definition: "een gebouw" }] },
  } as DictionaryEntry;
  vi.mocked(service.fetchWordsForList)
    .mockClear()
    .mockResolvedValueOnce({ items: [entry], total: 1 })
    .mockResolvedValueOnce({ items: [], total: 0 });
  const reloadLists = vi.fn().mockResolvedValue(undefined);
  const notifyListsUpdated = vi.fn();
  render(
    <Harness
      locale="en"
      collection
      initial={{ applyListFilter: true }}
      reloadLists={reloadLists}
      notifyListsUpdated={notifyListsUpdated}
    />,
  );

  fireEvent.click(await screen.findByRole("button", { name: /het huis/ }));
  await waitFor(() =>
    expect(service.fetchDictionaryEntryById).toHaveBeenCalledWith(
      "owned-entry",
      "user-1",
    ),
  );
  const detail = await screen.findByTestId("library-detail-desktop");
  fireEvent.click(
    within(detail.parentElement!).getByRole("button", {
      name: "Simulate saved collection membership",
    }),
  );

  await waitFor(() => expect(service.fetchWordsForList).toHaveBeenCalledTimes(2));
  expect(service.fetchWordsForList).toHaveBeenLastCalledWith(
    "owned-list",
    "user",
    expect.objectContaining({ query: "goed", page: 1 }),
  );
  expect(reloadLists).toHaveBeenCalledOnce();
  expect(notifyListsUpdated).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: /het huis/ })).not.toBeInTheDocument();
});

test("switching from a pending collection read to dictionary search fences the old collection response", async () => {
  const service = await import("@/lib/trainingService");
  const oldCollectionRead = deferred<{ items: DictionaryEntry[]; total: number }>();
  vi.mocked(service.fetchWordsForList).mockClear().mockReturnValueOnce(oldCollectionRead.promise);
  fetchGroupPage.mockReset().mockResolvedValue({
    groups: [nextPageGroup],
    selectedTierComplete: true,
    nextGroupCursor: null,
  });

  const view = render(
    <Harness locale="en" collection initial={{ applyListFilter: true }} />,
  );
  await waitFor(() => expect(service.fetchWordsForList).toHaveBeenCalledTimes(1));

  view.rerender(<Harness locale="en" />);
  expect(await screen.findByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();

  await act(async () => {
    oldCollectionRead.resolve({
      items: [{
        id: "stale-collection-entry",
        headword: "verouderd",
        language_code: "nl",
        dictionary_name: "My collection",
        part_of_speech: "zn",
        raw: { meanings: [{ definition: "stale collection result" }] },
      } as DictionaryEntry],
      total: 1,
    });
  });

  expect(screen.queryByText("stale collection result")).not.toBeInTheDocument();
  expect(screen.getByTestId("library-headword-group-group-goed-next-page")).toBeInTheDocument();
});

test("a collection response arriving during query debounce cannot replace current results", async () => {
  const service = await import("@/lib/trainingService");
  const oldRead = deferred<{ items: DictionaryEntry[]; total: number }>();
  const newRead = deferred<{ items: DictionaryEntry[]; total: number }>();
  vi.mocked(service.fetchWordsForList).mockClear().mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);
  render(<Harness locale="en" collection initial={{ applyListFilter: true }} />);
  await waitFor(() => expect(service.fetchWordsForList).toHaveBeenCalledTimes(1));

  vi.useFakeTimers();
  try {
    fireEvent.change(screen.getByRole("textbox", { name: "Search words" }), {
      target: { value: "gracht" },
    });
    await act(async () => {
      oldRead.resolve({
        items: [{
          id: "stale-collection-entry",
          headword: "verouderd",
          language_code: "nl",
          dictionary_name: "My collection",
          part_of_speech: "zn",
          raw: { meanings: [{ definition: "stale collection result" }] },
        } as DictionaryEntry],
        total: 1,
      });
    });
    expect(screen.queryByText("stale collection result")).not.toBeInTheDocument();
    expect(service.fetchWordsForList).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(service.fetchWordsForList).toHaveBeenCalledTimes(2);
    expect(service.fetchWordsForList).toHaveBeenLastCalledWith("owned-list", "user", expect.objectContaining({ query: "gracht" }));
    await act(async () => {
      newRead.resolve({
        items: [{
          id: "fresh-collection-entry",
          headword: "gracht",
          language_code: "nl",
          dictionary_name: "My collection",
          part_of_speech: "zn",
          raw: { meanings: [{ definition: "fresh collection result" }] },
        } as DictionaryEntry],
        total: 1,
      });
    });
    expect(screen.getByText("fresh collection result")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

test("a pending same-scope lookup is deduplicated across close and reopen", async () => {
  const pending = deferred<unknown>();
  fetchGroupPage.mockReset().mockReturnValueOnce(pending.promise);
  const view = render(<Harness open />);

  await waitFor(() => expect(fetchGroupPage).toHaveBeenCalledTimes(1));
  view.rerender(<Harness open={false} />);
  view.rerender(<Harness open />);
  await act(async () => {
    pending.resolve({
      groups: [firstGroup],
      selectedTierComplete: true,
      nextGroupCursor: null,
    });
  });

  expect(fetchGroupPage).toHaveBeenCalledTimes(1);
  expect(await screen.findByTestId("library-headword-group-group-goed-main")).toBeInTheDocument();
});

test("shows a generic availability notice for a collection with inaccessible source links", async () => {
  render(<Harness locale="en" collection unavailableSourceCount={1} initial={{applyListFilter:true}} />);

  const notice = await screen.findByText(/Some words are temporarily unavailable/);
  expect(notice).toHaveAttribute("role", "status");
  expect(notice).not.toHaveTextContent("dictionary-");
});

test("approved Library omits personal entry controls without calling the create API", async () => {
  const service = await import("@/lib/trainingService");
  vi.mocked(service.createUserDictionaryEntry).mockClear();
  render(<Harness locale="en" />);
  await waitFor(() => expect(fetchGroupPage).toHaveBeenCalled());
  expect(screen.queryByText("My dictionary")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", {name:"Add entry"})).not.toBeInTheDocument();
  expect(service.createUserDictionaryEntry).not.toHaveBeenCalled();
});

test.each(["en", "nl", "ru"] as const)("approved Library toolbar omits query instruction in %s", async (locale) => {
  const {getUiMessages} = await import("@/lib/uiMessages");
  await act(async () => { render(<Harness locale={locale} initial={{query:""}} />); });
  expect(screen.queryByText(getUiMessages(locale).library.typeQuery)).not.toBeInTheDocument();
});

test("approved Library browses immediately with server totals and cursor paging", async () => {
  const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
  readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
  fetchGroupPage.mockReset().mockResolvedValue({groups:[homographGroup],selectedTierComplete:false,nextGroupCursor:"browse-next",librarySearch:{totalGroups:42,matchingEntryIds:["entry-goed-zn"]}});
  render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:""}}/></AccountMaterialProvider>);
  await screen.findByTestId("library-headword-group-group-goed-homograph");
  expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({query:"",cursor:null,libraryScope:{dictionaryIds:null,filters:{parts:[],article:null}}}));
  fireEvent.click(screen.getByRole("button", {name:"42 articles"}));
  expect(screen.getByText("Found: 42")).toBeInTheDocument();
  expect(screen.getByText("1 / 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Next"}));
  await waitFor(()=>expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({query:"",cursor:"browse-next"})));
});

test("initial browse loading does not show an empty result and failure can retry", async () => {
  const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
  const pending=deferred<unknown>();
  readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
  fetchGroupPage.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValue({groups:[homographGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:1,matchingEntryIds:["entry-goed-zn"]}});
  render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:""}}/></AccountMaterialProvider>);
  await waitFor(()=>expect(fetchGroupPage).toHaveBeenCalled());
  expect(screen.queryByText("No words found")).not.toBeInTheDocument();
  expect(screen.queryByText("Found: 0")).not.toBeInTheDocument();
  expect(screen.queryByTestId("library-group-pagination")).not.toBeInTheDocument();
  expect(screen.queryByTestId("library-headword-group-group-goed-homograph")).not.toBeInTheDocument();
  await act(async()=>{pending.reject(new Error("lookup_http_503"));});
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.queryByText("Found: 0")).not.toBeInTheDocument();
  expect(screen.queryByTestId("library-group-pagination")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Try again"}));
  await screen.findByTestId("library-headword-group-group-goed-homograph");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("returning to Library within a second retains results without another list request",async () => {
 fetchGroupPage.mockReset();
 fetchGroupPage.mockResolvedValue({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null});
 const view=render(<Harness open />);
 await screen.findByTestId("library-headword-group-group-goed-main");
 const firstReads=fetchGroupPage.mock.calls.length;
 view.rerender(<Harness open={false}/>);
 view.rerender(<Harness open/>);
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
 expect(screen.getByTestId("library-headword-group-group-goed-main")).toBeVisible();
 expect(fetchGroupPage).toHaveBeenCalledTimes(firstReads);
});


test("preloaded results are reused on first visible entry", async () => {
  fetchGroupPage.mockReset().mockResolvedValue({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null});
  const view=render(<Harness open={false} preload />);
  await screen.findByTestId("library-headword-group-group-goed-main");
  const reads=fetchGroupPage.mock.calls.length;
  view.rerender(<Harness open preload />);
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  expect(fetchGroupPage).toHaveBeenCalledTimes(reads);
});

test("returning after freshness expires refreshes retained results", async () => {
  fetchGroupPage.mockReset().mockResolvedValue({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null});
  const view=render(<Harness open preload />);
  await screen.findByTestId("library-headword-group-group-goed-main");
  const reads=fetchGroupPage.mock.calls.length;
  view.rerender(<Harness open={false} preload />);
  const now=Date.now();
  const clock=vi.spyOn(Date,"now").mockReturnValue(now+31000);
  try {
    view.rerender(<Harness open preload />);
    await waitFor(()=>expect(fetchGroupPage).toHaveBeenCalledTimes(reads+1));
    expect(screen.getByTestId("library-headword-group-group-goed-main")).toBeVisible();
  } finally { clock.mockRestore(); }
});

test("background refresh failure retains the usable Library list", async () => {
  fetchGroupPage.mockReset().mockResolvedValue({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null});
  const view=render(<Harness open preload />);
  await screen.findByTestId("library-headword-group-group-goed-main");
  view.rerender(<Harness open={false} preload />);
  fetchGroupPage.mockRejectedValueOnce(new Error("lookup_http_503"));
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.now()+31000);
  try {
    view.rerender(<Harness open preload />);
    await screen.findByRole("alert");
    expect(screen.getByTestId("library-headword-group-group-goed-main")).toBeVisible();
  } finally { clock.mockRestore(); }
});

test.each([
  {placement: "panel" as const},
  {placement: "dialog" as const},
])("one filter entry opens the complete $placement form without a second material picker", async ({placement}) => {
  const {AccountMaterialProvider} = await import("@/components/practice/material/AccountMaterialProvider");
  const {LibraryPresentationContext} = await import("@/components/practice/library/LibraryPresentationContext");
  const {getUiMessages} = await import("@/lib/uiMessages");
  const copy = getUiMessages("en");
  readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
  const group = goedGroup("unified-filter", scopeB, "Enabled B", [sense("unified-entry", "zn")]);
  fetchGroupPage.mockReset().mockResolvedValue({groups:[group], selectedTierComplete:true, nextGroupCursor:null, librarySearch:{totalGroups:1, matchingEntryIds:["unified-entry"]}});
  render(<LibraryPresentationContext.Provider value={{
    filterPlacement:placement,
    renderColumns:({defaultColumns,filters})=><>{defaultColumns}{filters}</>,
  }}><AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:""}}/></AccountMaterialProvider></LibraryPresentationContext.Provider>);
  await screen.findByTestId("library-headword-group-unified-filter");
  expect(screen.getAllByTitle(copy.library.filters)).toHaveLength(1);
  expect(screen.queryByRole("button",{name:/^Material$|^Материал$/})).not.toBeInTheDocument();
  openScopeFilters(copy.library.filters);
  const form = screen.getByRole(placement === "panel" ? "region" : "dialog",{name:copy.library.filterTitle});
  expect(within(form).getByRole("button",{name:new RegExp(`^${copy.builder.source}`)})).toBeInTheDocument();
  fireEvent.click(within(form).getByRole("button",{name:new RegExp(`^${copy.builder.partOfSpeech}`)}));
  expect(within(form).getByRole("button",{name:"Nouns"})).toBeInTheDocument();
  fireEvent.click(within(form).getByRole("button",{name:"Nouns"}));
  fireEvent.click(within(form).getByRole("button",{name:copy.builder.cancel}));
  expect(screen.queryByRole(placement === "panel" ? "region" : "dialog",{name:copy.library.filterTitle})).not.toBeInTheDocument();
  // Reopening proves that changing the shared form did not apply the draft.
  openScopeFilters(copy.library.filters);
  const reopened = screen.getByRole(placement === "panel" ? "region" : "dialog",{name:copy.library.filterTitle});
  fireEvent.click(within(reopened).getByRole("button",{name:new RegExp(`^${copy.builder.partOfSpeech}`)}));
  expect(within(reopened).getByRole("button",{name:"Nouns"})).toHaveAttribute("aria-pressed","false");
  expect(screen.getAllByTitle(copy.library.filters)).toHaveLength(1);
});

test("a vanished explicit collection keeps its scope and reports unavailable instead of browsing all words", async () => {
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
 fetchGroupPage.mockReset().mockRejectedValue(Object.assign(new Error("material-unavailable"),{name:"PlatformV2LibraryLookupError",kind:"material-unavailable"}));
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:"",applyListFilter:true,collectionId:"vanished"}}/></AccountMaterialProvider>);
 await screen.findByText("This collection or label is no longer available.");
 expect(fetchGroupPage.mock.calls.every(call=>call[0].libraryScope?.material?.id==="vanished")).toBe(true);
});
test("a label with unavailable sources shows its own scope and an availability warning", async () => {
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
 fetchGroupPage.mockReset().mockResolvedValue({groups:[],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:0,matchingEntryIds:[],unavailableEntryCount:2}});
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:"",labelId:"youtube",labelName:"YouTube"}}/></AccountMaterialProvider>);
 await screen.findByText(/Some words are temporarily unavailable/);
 expect(screen.getAllByText(/YouTube/).length).toBeGreaterThan(0);
});

 test("archiving closes the article, refreshes counts and does not auto-open a remaining article",async()=>{
   const reloadLists=vi.fn().mockResolvedValue(undefined),notify=vi.fn();
   fetchGroupPage.mockReset().mockResolvedValue({groups:[firstGroup,homographGroup],selectedTierComplete:true,nextGroupCursor:null});
   render(<Harness reloadLists={reloadLists} notifyListsUpdated={notify}/>);
   await waitFor(()=>expect(screen.getByTestId("library-detail-desktop")).toBeInTheDocument());
   const before=fetchGroupPage.mock.calls.length;
   fireEvent.click(screen.getByRole("button",{name:"Simulate archived entry"}));
   await waitFor(()=>expect(fetchGroupPage.mock.calls.length).toBeGreaterThan(before));
   await waitFor(()=>expect(screen.queryByTestId("library-detail-desktop")).not.toBeInTheDocument());
   expect(reloadLists).toHaveBeenCalled();expect(notify).toHaveBeenCalled();
 });

test("ordinary Library reads retain frequency, entry type, meaning limit and sort after a response",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
 const filters={parts:[] as const,article:null,vocabulary:{mode:"frequency" as const,materialKinds:["word" as const],profile:"written" as const,from:101,to:500,meanings:2 as const},sort:"written" as const};
 fetchGroupPage.mockReset().mockResolvedValue({groups:[homographGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:1,matchingEntryIds:["entry-goed-zn"]}});
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:"",entryFilters:{...filters,parts:[]}}}/></AccountMaterialProvider>);
 await screen.findByTestId("library-headword-group-group-goed-homograph");
 expect(fetchGroupPage).toHaveBeenLastCalledWith(expect.objectContaining({libraryScope:{dictionaryIds:null,filters:{...filters,parts:[]}},cursor:null}));
 openScopeFilters("Search filters");
 await screen.findByRole("dialog",{name:"Library filters"});
 expect(screen.getByRole("button",{name:"By frequency"})).toHaveAttribute("aria-pressed","true");
 expect(screen.getByRole("button",{name:"Written"})).toHaveAttribute("aria-pressed","true");
 expect(screen.getByRole("button",{name:"First 2 meanings"})).toHaveAttribute("aria-pressed","true");
 expect(screen.getByRole("button",{name:"First 3 meanings"})).toHaveAttribute("aria-pressed","false");
});

test("the default Words search category keeps the sorting action visible",async()=>{
 const {AccountMaterialProvider}=await import("@/components/practice/material/AccountMaterialProvider");
 readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:"bank",searchCategory:undefined}}/></AccountMaterialProvider>);
 expect(await screen.findByRole("button",{name:"Sort: Alphabetical"})).toBeInTheDocument();
});

test('applied counter uses selected meaning totals and discards old-scope late totals',async()=>{
 const oldRead=deferred<unknown>();
 fetchGroupPage.mockReset().mockResolvedValueOnce({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:73,totalMeanings:191,matchingEntryIds:[]}}).mockReturnValueOnce(oldRead.promise).mockResolvedValueOnce({groups:[nextPageGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:73,totalMeanings:115,matchingEntryIds:[]}});
 const view=render(<Harness locale="en" initial={{query:'goed'}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'73 articles'}));
 await screen.findByText('73 articles · 191 meanings');
 fireEvent.change(screen.getByRole('textbox',{name:'Search words'}),{target:{value:'old'}});
 await waitFor(()=>expect(fetchGroupPage).toHaveBeenCalledTimes(2));
 fireEvent.change(screen.getByRole('textbox',{name:'Search words'}),{target:{value:'new'}});
 await screen.findByText('73 articles · 115 meanings');
 expect(fetchGroupPage.mock.calls[1][0].signal.aborted).toBe(true);
 await act(async()=>{oldRead.resolve({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:73,totalMeanings:191,matchingEntryIds:[]}});});
 expect(screen.queryByText('73 articles · 191 meanings')).toBeNull();
 expect(screen.getByText('73 articles · 115 meanings')).toBeInTheDocument();
 view.unmount();
});

test('bulk article choices persist across pages and page selection stays page-scoped',async()=>{
 const {AccountMaterialProvider}=await import('@/components/practice/material/AccountMaterialProvider');
 readableSources.mockReset().mockResolvedValue([source(scopeB,'Enabled B')]);
 fetchGroupPage.mockReset().mockImplementation(async(input:{cursor:string|null})=>input.cursor
  ? {groups:[nextPageGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:51,totalMeanings:51,matchingEntryIds:['entry-goed-next']}}
  : {groups:[firstGroup],selectedTierComplete:false,nextGroupCursor:'page-two',librarySearch:{totalGroups:51,totalMeanings:51,matchingEntryIds:['entry-goed-bn']}});
 render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:''}}/></AccountMaterialProvider>);
 const first=await screen.findByTestId('library-headword-group-group-goed-main');
 fireEvent.click(screen.getByRole('button',{name:'51 articles'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'Select articles'}));
 fireEvent.click(first);
 expect(screen.getByRole('button',{name:'Selected: 1'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Next'}));
 await screen.findByTestId('library-headword-group-group-goed-next-page');
 fireEvent.click(screen.getByRole('button',{name:'Selected: 1'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'Select this page'}));
 expect(screen.getByRole('button',{name:'Selected: 2'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Selected: 2'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'Clear this page'}));
 expect(screen.getByRole('button',{name:'Selected: 1'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Previous'}));
 expect(await screen.findByTestId('library-headword-group-group-goed-main')).toHaveAttribute('aria-pressed','true');
});

test('whole-filter selection can exclude a row without a checkbox',async()=>{
 const {AccountMaterialProvider}=await import('@/components/practice/material/AccountMaterialProvider');
 readableSources.mockReset().mockResolvedValue([source(scopeB,'Enabled B')]);
 fetchGroupPage.mockReset().mockResolvedValue({groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null,librarySearch:{totalGroups:1,totalMeanings:2,matchingEntryIds:['entry-goed-bn']}});
 const view=render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}><Harness locale="en" initial={{query:''}}/></AccountMaterialProvider>);
 const row=await screen.findByTestId('library-headword-group-group-goed-main');
 fireEvent.click(screen.getByRole('button',{name:'1 article'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'Select all in this filter (1)'}));
 expect(row).toHaveAttribute('aria-pressed','true');
 expect(view.container.querySelector('input[type=checkbox]')).toBeNull();
 fireEvent.click(row);expect(row).toHaveAttribute('aria-pressed','false');
 expect(screen.getByRole('button',{name:'All − 1'})).toBeInTheDocument();
});
test("a late first translation preference keeps a Pick article mounted but a lost source removes it", async () => {
  const { EditorialCatalog } = await import("@/components/library/catalog/EditorialCatalog");
  const demo = {id:"pick",name:"Demo",type:"curated" as const,language_code:"nl",description:"A1 · Demo"};
  const catalog = (translationLang:string|null) => <EditorialCatalog lists={[demo]} language="nl" locale="en"
    previewUserId="user-1" translationLang={translationLang} onOpen={vi.fn()}/>;
  const page = {groups:[firstGroup],selectedTierComplete:true,nextGroupCursor:null,
    librarySearch:{totalGroups:1,totalMeanings:1,matchingEntryIds:["entry-goed-bn"]}};
  fetchGroupPage.mockReset().mockResolvedValue(page);
  const view = render(catalog(null));
  fireEvent.click(screen.getByRole("button",{name:/Demo/}));
  fireEvent.click(await screen.findByTestId("library-headword-group-group-goed-main"));
  const article = screen.getByTestId("library-detail-all");
  view.rerender(catalog("en"));
  expect(article).toBeInTheDocument();
  await waitFor(() => expect(fetchGroupPage.mock.calls.at(-1)?.[0].translationTargetLanguageCode).toBe("en"));
  expect(screen.getByTestId("library-detail-all")).toBe(article);
  fetchGroupPage.mockRejectedValueOnce({kind:"material-unavailable"});
  view.rerender(catalog("es"));
  await screen.findByRole("alert");
  expect(screen.queryByTestId("library-detail-all")).toBeNull();
});

test("Library catalog opens the selected curated scope in Words and only hands it off on request", async () => {
  const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  const { LibraryDestination } = await import("@/components/navigation/LibraryDestination");
  const { catalogCopy } = await import("@/components/library/catalog/copy");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED", "false");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "false");
  readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
  fetchGroupPage.mockReset().mockResolvedValue({
    groups: [firstGroup], selectedTierComplete: true, nextGroupCursor: null,
    librarySearch: {totalGroups: 1, totalMeanings: 2, matchingEntryIds: ["entry-goed-bn"]},
  });
  const repository = materialRepository();
  const onTrainSelection = vi.fn();
  const onReloadLists = vi.fn(async () => {});
  const demo = {id: "00000000-0000-5000-8000-000000000001", name: "Demo 01", type: "curated" as const, language_code: "nl", description: "A1 · Demo", available_item_count: 2};
  const starter = {...demo, id: "starter", name: "Starter", is_starter: true};
  const library = (visible: boolean) => <AccountMaterialProvider userId="user-1" repository={repository}>
    <LibraryDestination open userId="user-1" language="nl" interfaceLanguage="en" translationLang="en"
      activeList={starter} lists={visible ? [starter, demo, {...demo,id:"00000000-0000-5000-8000-000000000002", name:"Demo 02"}] : [starter]}
      onReloadLists={onReloadLists} onTrainSelection={onTrainSelection}/>
  </AccountMaterialProvider>;
  const view = render(library(true));
  const catalogTab = () => screen.getByRole("button", {name: catalogCopy("en").tab});
  fireEvent.click(catalogTab());
  fireEvent.change(screen.getByRole("searchbox"), {target: {value: "Demo 01"}});
  const opener = screen.getByRole("button", {name: /Demo 01/});
  expect(opener).toBeVisible();
  fireEvent.click(opener);
  expect(opener).toBeInTheDocument();
  await screen.findByTestId("library-headword-group-group-goed-main");
  expect(screen.queryByRole("button", {name:"1 article"})).toBeNull();
  expect(onTrainSelection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:catalogCopy("en").open}));
  expect(opener).not.toBeVisible();
  await screen.findByTestId("library-headword-group-group-goed-main");
  expect(fetchGroupPage.mock.calls.at(-1)?.[0]).toMatchObject({
    query: "", contentLanguageCode: "nl", cursor: null,
    libraryScope: {material: {kind: "collection", id: demo.id, collectionType: "curated"}},
  });
  expect(onTrainSelection).not.toHaveBeenCalled();
  expect(onReloadLists).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", {name: "1 article"}));
  fireEvent.click(screen.getByRole("menuitem", {name: "Set up training with these words"}));
  expect(onTrainSelection).toHaveBeenCalledOnce();
  expect(onTrainSelection).toHaveBeenCalledWith(expect.objectContaining({
    languageCode: "nl",
    material: expect.objectContaining({materialMode: "collection", listValue: `curated:${demo.id}`}),
  }));
  fireEvent.click(catalogTab());
  const backToPicks = screen.getByRole("button", {name: "Back · " + catalogCopy("en").tab});
  expect(backToPicks).toHaveFocus();
  expect(screen.getByRole("region", {name: demo.name})).toBeVisible();
  fireEvent.click(backToPicks);
  await waitFor(() => expect(opener).toHaveFocus());
  expect(screen.getByRole("searchbox")).toHaveValue("Demo 01");
  fireEvent.click(screen.getByRole("button", {name: "Words"}));
  fireEvent.click(await screen.findByTestId("library-headword-group-group-goed-main"));
  expect(screen.getByTestId("library-detail-desktop")).toBeInTheDocument();
  expect(screen.getByTestId("library-detail-mobile")).toBeInTheDocument();
  const reads = fetchGroupPage.mock.calls.length;
  view.rerender(library(false));
  expect(screen.queryByRole("button", {name: catalogCopy("en").tab})).not.toBeInTheDocument();
  expect(screen.getByText("This collection is no longer available.")).toBeInTheDocument();
  expect(screen.queryByRole("button", {name: "1 article"})).not.toBeInTheDocument();
  expect(screen.queryByTestId("library-headword-group-group-goed-main")).not.toBeInTheDocument();
  expect(screen.queryByTestId("library-detail-desktop")).not.toBeInTheDocument();
  expect(screen.queryByTestId("library-detail-mobile")).not.toBeInTheDocument();
  expect(fetchGroupPage).toHaveBeenCalledTimes(reads);
  view.rerender(library(true));
  await screen.findByTestId("library-headword-group-group-goed-main");
  expect(fetchGroupPage).toHaveBeenCalledTimes(reads + 1);
  expect(screen.queryByTestId("library-detail-mobile")).not.toBeInTheDocument();
});

test("legacy history and filter edits preserve a curated source without user ownership", async () => {
  const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  const { LibraryPresentationContext } = await import("@/components/practice/library/LibraryPresentationContext");
  const { LibraryDestination } = await import("@/components/navigation/LibraryDestination");
  const { getUiMessages } = await import("@/lib/uiMessages");
  const keys = await import("@/lib/collections/useLanguageSourceKeys");
  const demo = {id: "00000000-0000-5000-8000-000000000002", name: "Demo history", type: "curated" as const, language_code: "nl", description: "A1 · Demo"};
  const key = "2000nl:library-recent:history-reader";
  const sources = vi.spyOn(keys, "useLanguageSourceKeys").mockReturnValue({keys: new Set(["collection:" + demo.id]), retry: vi.fn()});
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED", "false");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "false");
  readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
  fetchGroupPage.mockReset().mockResolvedValue({
    groups: [firstGroup], selectedTierComplete: true, nextGroupCursor: null,
    librarySearch: {totalGroups: 1, totalMeanings: 2, matchingEntryIds: ["entry-goed-bn"]},
  });
  localStorage.setItem(key, JSON.stringify([{
    languageCode: "nl", query: "", dictionaryId: null, collectionId: demo.id,
    collectionOwnership: "owned", sourceName: demo.name, category: "headwords",
    labelId: null, labelName: null, filters: {parts: [], article: null},
  }]));
  try {
    const copy = getUiMessages("en");
    render(<LibraryPresentationContext.Provider value={{
      renderColumns: ({controller, defaultColumns, filters}) => <>
        <output data-testid="list-ownership">{String(controller.state.collectionOwnership)}</output>
        {defaultColumns}{filters}
      </>,
    }}>
      <AccountMaterialProvider userId="history-reader" repository={materialRepository()}>
        <LibraryDestination open userId="history-reader" language="nl" interfaceLanguage="en"
          translationLang="en" lists={[demo]} activeList={null} onReloadLists={vi.fn()}/>
      </AccountMaterialProvider>
    </LibraryPresentationContext.Provider>);
    await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(screen.getByTitle(copy.library.filters));
    fireEvent.click(screen.getByRole("menuitem", {name: /Demo history/}));
    expect(screen.getByTestId("list-ownership")).toHaveTextContent("null");
    await waitFor(() => expect(JSON.parse(localStorage.getItem(key)!)[0]).toMatchObject({
      collectionOwnership: null, collectionId: demo.id,
    }));
    openScopeFilters(copy.library.filters);
    const panel = within(screen.getByRole("dialog"));
    fireEvent.click(panel.getByRole("button", {name: /^Part of speech/}));
    fireEvent.click(panel.getByRole("button", {name: "Nouns"}));
    const apply = panel.getByRole("button", {name: copy.library.showResults});
    await waitFor(() => expect(apply).toBeEnabled());
    fireEvent.click(apply);
    expect(screen.getByTestId("list-ownership")).toHaveTextContent("null");
    await waitFor(() => expect(fetchGroupPage.mock.calls.at(-1)?.[0]).toMatchObject({
      libraryScope: {material: {collectionType: "curated", id: demo.id}, filters: {parts: ["noun"]}},
    }));
  } finally {
    sources.mockRestore();
    localStorage.removeItem(key);
  }
});

test("an explicit list filter with no matching metadata never offers training on all dictionaries", async () => {
  const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  readableSources.mockReset().mockResolvedValue([source(scopeB, "Enabled B")]);
  fetchGroupPage.mockReset().mockResolvedValue({
    groups: [firstGroup], selectedTierComplete: true, nextGroupCursor: null,
    librarySearch: {totalGroups: 1, totalMeanings: 2, matchingEntryIds: ["entry-goed-bn"]},
  });
  render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}>
    <Harness locale="en" collection onTrainSelection={vi.fn()} initial={{
      query: "", applyListFilter: true, collectionId: "missing", collectionOwnership: "owned",
    }}/>
  </AccountMaterialProvider>);
  fireEvent.click(await screen.findByRole("button", {name: "1 article"}));
  expect(screen.getByRole("menuitem", {name: "Select articles"})).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", {name: "Set up training with these words"})).not.toBeInTheDocument();
});

test('an unavailable material source never renders retained article rows',async()=>{
 await act(async()=>{render(<Harness locale="en" collection sourceRead={{collectionId:'owned-list',type:'user',status:'error',onRetry:vi.fn()}} initial={{query:'',applyListFilter:true,groupResults:buildLibraryHeadwordGroupResults([firstGroup]),groupTotal:1}}/>);});
 expect(document.querySelector('[data-group-id="group-goed-main"]')).not.toBeInTheDocument();
 expect(screen.queryByText('goed')).not.toBeInTheDocument();
 expect(screen.queryByTestId('library-group-pagination')).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:/^1 article$/})).not.toBeInTheDocument();
 expect(screen.queryByRole('menuitem',{name:'Select articles'})).not.toBeInTheDocument();
});

test("mobile Back closes the article and keeps the selected search results", async () => {
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  history.pushState({}, "", "/?destination=library");
  const original = window.matchMedia;
  const media = vi.spyOn(window, "matchMedia").mockImplementation(query =>
    ({...original(query), matches: query === "(max-width: 700px)"}));
  try {
    fetchGroupPage.mockReset().mockResolvedValue({
      groups: [firstGroup], selectedTierComplete: true, nextGroupCursor: null,
    });
    render(<Harness locale="en"/>);
    const row = await screen.findByTestId("library-headword-group-group-goed-main");
    fireEvent.click(row);
    expect(await screen.findByTestId("library-detail-mobile")).toBeInTheDocument();
    await waitFor(() => expect(history.state?.__backLayer).toBe(1));
    history.back();
    await waitFor(() => expect(screen.queryByTestId("library-detail-mobile")).toBeNull());
    expect(screen.getByRole("textbox", {name: "Search words"})).toHaveValue("goed");
    expect(row).toBeInTheDocument();
    expect(location.search).toBe("?destination=library");
  } finally {
    media.mockRestore();
  }
});

test("Back closes a bulk actions menu before cancelling selection", async () => {
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  history.pushState({}, "", "/?destination=library");
  const {AccountMaterialProvider} = await import("@/components/practice/material/AccountMaterialProvider");
  readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
  fetchGroupPage.mockReset().mockResolvedValue({
    groups:[firstGroup], selectedTierComplete:true, nextGroupCursor:null,
    librarySearch:{totalGroups:1,totalMeanings:2,matchingEntryIds:["entry-goed-bn"]},
  });
  render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}>
    <Harness locale="en" initial={{query:""}}/>
  </AccountMaterialProvider>);
  fireEvent.click(await screen.findByRole("button", {name:"1 article"}));
  fireEvent.click(screen.getByRole("menuitem", {name:"Select articles"}));
  fireEvent.click(screen.getByTestId("library-headword-group-group-goed-main"));
  fireEvent.click(screen.getByRole("button", {name:"Selected: 1"}));
  await waitFor(() => expect(history.state?.__backLayer).toBe(2));
  history.back();
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByRole("button", {name:"Selected: 1"})).toHaveFocus();
  history.back();
  expect(await screen.findByRole("button", {name:"1 article"})).toBeVisible();
  expect(location.search).toBe("?destination=library");
});

describe("Words selection and protected meaning actions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  async function renderWords(initial:Partial<DictionarySearchTabState> = {}, onTrainSelection=vi.fn()) {
    const {AccountMaterialProvider} = await import("@/components/practice/material/AccountMaterialProvider");
    readableSources.mockReset().mockResolvedValue([source(scopeB,"Enabled B")]);
    render(<AccountMaterialProvider userId="user-1" repository={materialRepository()}>
      <Harness locale="en" collection onTrainSelection={onTrainSelection}
        initial={{query:"",applyListFilter:true,collectionId:"owned-list", ...initial}}/>
    </AccountMaterialProvider>);
    return onTrainSelection;
  }

  const page = {groups:[firstGroup,nextPageGroup], selectedTierComplete:true, nextGroupCursor:null,
    librarySearch:{totalGroups:2,totalMeanings:2,matchingEntryIds:["entry-goed-bn","entry-goed-next"]}};
  const plan = {status:"preview" as const,planId:"00000000-0000-4000-8000-000000000003",articleCount:1,
    meaningCount:1,changedMeaningCount:1,changedDirectionCount:1,knownBefore:0,knownAfter:1,knownInDirection:0,protectedDirectionCount:0};

  test("clearing Remaining keeps the unique all-meanings projection on this collection", async () => {
    fetchGroupPage.mockReset().mockResolvedValueOnce({...page,groups:[],
      librarySearch:{totalGroups:0,totalMeanings:0,matchingEntryIds:[]}}).mockResolvedValue(page);
    await renderWords({collectionProgress:"remaining",collectionContains:"goed"});
    fireEvent.click(await screen.findByRole("button",{name:"All"}));
    await screen.findByRole("button",{name:"2 articles"});
    expect(fetchGroupPage.mock.calls.at(-1)?.[0].libraryScope.material).toEqual({
      kind:"collection",collectionType:"user",id:"owned-list",progress:"all"});
  });

  test("Select, all minus one and Undo preserve the exact collection and refresh a completed Remaining list", async () => {
    const client = await import("@/lib/platform/wordsKnownClient");
    const prepare=vi.spyOn(client,"prepareWordsKnown").mockResolvedValue(plan);
    const receipt=vi.spyOn(client,"wordsKnownReceipt").mockResolvedValueOnce({...plan,status:"committed"})
      .mockResolvedValueOnce({...plan,status:"undone"});
    const knowledge=vi.spyOn(client,"readMeaningKnowledge").mockResolvedValue(new Map());
    fetchGroupPage.mockReset().mockResolvedValueOnce(page).mockResolvedValueOnce({...page,groups:[],
      librarySearch:{totalGroups:0,totalMeanings:0,matchingEntryIds:[]}}).mockResolvedValue(page);
    await renderWords({collectionProgress:"remaining",collectionContains:"goed"});
    await screen.findByRole("button",{name:"2 articles"});
    expect(fetchGroupPage.mock.calls[0][0].libraryScope.material).toMatchObject({progress:"remaining",contains:"goed"});
    expect(knowledge).toHaveBeenCalledWith("user-1",["entry-goed-bn","entry-goed-next"],"nl",expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button",{name:"Select"}));
    expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Selected: 0"}));
    expect(screen.getByRole("menuitem",{name:"Mark as known"})).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem",{name:"Select all in this filter (2)"}));
    fireEvent.click(screen.getByTestId("library-headword-group-group-goed-next-page"));
    fireEvent.click(screen.getByRole("button",{name:"All − 1"}));
    fireEvent.click(screen.getByRole("menuitem",{name:"Mark as known"}));
    fireEvent.click(await screen.findByRole("button",{name:"Mark 1 meaning as known"}));
    expect(prepare.mock.calls[0][1]).toMatchObject({all:true,groups:["group-goed-next-page"],
      material:{kind:"collection",collectionType:"user",id:"owned-list",progress:"remaining",contains:"goed"}});
    expect(await screen.findByRole("button",{name:"All"})).toBeEnabled();
    expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Undo"}));
    expect(await screen.findByRole("button",{name:"2 articles"})).toBeVisible();
    expect(receipt.mock.calls).toEqual([["user-1",plan.planId,"confirm"],["user-1",plan.planId,"undo"]]);
  });

  test("browser Forward restores the same article selection without preparing or replaying a change", async () => {
    await waitFor(()=>expect(history.state?.__backLayer).toBeUndefined());
    history.pushState({},"","/?destination=library");
    const client = await import("@/lib/platform/wordsKnownClient");
    const prepare=vi.spyOn(client,"prepareWordsKnown").mockResolvedValue(plan);
    const receipt=vi.spyOn(client,"wordsKnownReceipt");
    fetchGroupPage.mockReset().mockResolvedValue(page);
    await renderWords();
    await screen.findByRole("button",{name:"2 articles"});
    fireEvent.click(screen.getByRole("button",{name:"Select"}));
    fireEvent.click(screen.getByTestId("library-headword-group-group-goed-main"));
    await waitFor(()=>expect(history.state?.__backLayer).toBe(1));
    expect(screen.getByRole("button",{name:"Selected: 1"})).toHaveFocus();
    history.back();
    await screen.findByRole("button",{name:"2 articles"});
    history.forward();
    await screen.findByRole("button",{name:"Selected: 1"});
    expect(screen.getByTestId("library-headword-group-group-goed-main")).toHaveAttribute("aria-pressed","true");
    expect(prepare).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
  });

  test("partial pages cannot train until complete, and setup and quick start keep the same exact scope", async () => {
    const pending = deferred<typeof page>();
    fetchGroupPage.mockReset().mockImplementationOnce(input=>{input.onPartial(page);return pending.promise;});
    const train=await renderWords({collectionProgress:"remaining",collectionContains:"goed"});
    fireEvent.click(await screen.findByRole("button",{name:"2 articles"}));
    expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
    const setup=screen.getByRole("menuitem",{name:"Set up training with these words"});
    expect(setup).toBeDisabled();
    await act(async()=>pending.resolve(page));
    expect(setup).toBeEnabled();
    fireEvent.click(setup);
    fireEvent.click(screen.getByRole("button",{name:"Train"}));
    expect(train).toHaveBeenCalledTimes(2);
    expect(train.mock.calls[0][0].material.librarySelection).toMatchObject({progress:"remaining",contains:"goed"});
    expect(train.mock.calls[1][0].material).toEqual(train.mock.calls[0][0].material);
    expect(train.mock.calls[1][0].start).toBeDefined();
  });

  test.each(["examples","definitions"] as const)("empty %s cannot launch or set up training",async category=>{
    const empty = {id:category,total:0,page:{hasMore:false,nextCursor:null},items:[]};
    vi.spyOn(categorySearch,"readDictionaryCategory").mockImplementation(async (_scope,_category,publish)=>{
      publish(empty,true);return empty;
    });
    const train=await renderWords({query:"no match",searchCategory:category});
    fireEvent.click(await screen.findByRole("button",{name:"Found: 0"}));
    const setup=screen.getByRole("menuitem",{name:"Set up training with these words"});
    expect(setup).toBeDisabled();
    expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
    fireEvent.click(setup);
    expect(train).not.toHaveBeenCalled();
    expect(screen.queryByRole("button",{name:"Select"})).toBeNull();
  });

  test("Known requires every matching sense, ignoring the other meanings of the same article", async () => {
    const client = await import("@/lib/platform/wordsKnownClient");
    vi.spyOn(client,"readMeaningKnowledge").mockResolvedValue(new Map([["entry-goed-bn",{known:true,learningId:"one"}]]));
    fetchGroupPage.mockReset().mockResolvedValue(page);
    await renderWords();
    const row=await screen.findByTestId("library-headword-group-group-goed-main");
    expect(await within(row).findByText("Known")).toBeVisible();
    expect(within(screen.getByTestId("library-headword-group-group-goed-next-page")).queryByText("Known")).toBeNull();
  });
});
