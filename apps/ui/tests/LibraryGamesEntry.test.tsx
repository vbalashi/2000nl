import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { CollectionGamesEntry, SelectionGamesEntry } from "@/components/training/wordlist/LibraryGamesEntry";
import type { GameSelection } from "@/components/training/wordlist/libraryGameSelection";
import { DictionarySearchTab, createDictionarySearchTabState, type DictionarySearchTabState } from "@/components/training/wordlist/DictionarySearchTab";
import { furnitureEntry, financeEntry, multiSenseBankGroup } from "./platformV2LibraryFixture";

const { browse, search } = vi.hoisted(() => ({ browse: vi.fn(), search: vi.fn() }));
vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/platform/platformV2LibraryClient", () => ({ fetchPlatformV2LibraryGroupPage: browse }));
vi.mock("@/lib/platform/dictionaryCategorySearch", () => ({ fetchDictionaryCategoryPage: search }));
vi.mock("@/components/practice/material/AccountMaterialProvider", () => ({
  useAccountMaterial: () => ({ userId: "u", snapshot: { revision: 1 } }),
}));
vi.mock("@/components/practice/material/useLibraryMaterialSelection", () => ({
  useLibraryMaterialSelection: () => ({
    revision: 1, status: "ready", currentLanguageAllowed: true,
    languages: [{ code: "nl", label: "Dutch" }], dictionaries: [],
  }),
}));
vi.mock("@/lib/trainingService", () => ({
  fetchAvailableLearningLanguages: vi.fn().mockResolvedValue([]), fetchAvailableDictionarySources: vi.fn().mockResolvedValue([]),
  fetchDictionaryEntryById: vi.fn(),
}));
vi.mock("@/components/training/library-v2/LibraryWordDetail", () => ({ LibraryWordDetail: () => null }));
vi.mock("@/components/training/wordlist/WordDetailDrawer", () => ({ WordDetailDrawer: () => null }));
const onOpen = vi.fn();
const access = { onOpen, active: false };
const collection = { id: "c", name: "Reizen" };
const base: GameSelection = {
  groups: ["a"], all: false, language: "nl", query: "", dictionaryIds: null,
  category: "browse", material: { kind: "collection", id: "c", collectionType: "user" },
  filters: { parts: ["verb"], article: null },
};
const view = (selection: GameSelection, total = 2, active = false) =>
  <WordGamesContext.Provider value={{ onOpen, active }}>
    <SelectionGamesEntry locale="ru" selection={selection} total={total} ready/>
  </WordGamesContext.Provider>;
const play = () => fireEvent.click(screen.getByRole("button", { name: "Играть с выбранными" }));

beforeEach(() => vi.stubEnv("NODE_ENV", "development"));
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

test("Library games require an opted-in context", () => {
  const button = <CollectionGamesEntry locale="ru" collection={collection}/>;
  const { rerender } = render(button);
  expect(screen.queryByRole("button")).toBeNull();
  vi.stubEnv("NODE_ENV", "production");
  rerender(<WordGamesContext.Provider value={access}>{button}{view(base)}</WordGamesContext.Provider>);
  expect(screen.getAllByRole("button").length).toBeGreaterThan(0);
});

test("mobile collection details dismiss the native modal and pass only the collection identity", () => {
  const closeDetails = vi.fn();
  render(<WordGamesContext.Provider value={access}>
    <dialog open><CollectionGamesEntry locale="en" collection={{ ...collection }} closeDetails={closeDetails}/></dialog>
  </WordGamesContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Play with the whole collection" }));
  expect(closeDetails).toHaveBeenCalledOnce();
  expect(onOpen).toHaveBeenCalledWith({ kind: "collection", ...collection });
  expect(browse).not.toHaveBeenCalled();
});

test("the handoff retains explicit groups from earlier pages and the entire filter", () => {
  const { rerender } = render(view(base));
  const checked = { ...base, groups: ["b", "a"] };
  rerender(view(checked));
  play();
  expect(onOpen).toHaveBeenCalledWith({ kind: "scope", selection: checked, total: 2 });
  rerender(view(checked, 2, true));
  expect(screen.queryByRole("button")).toBeNull();
  rerender(view(checked));
  play();
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(browse).not.toHaveBeenCalled();
  expect(search).not.toHaveBeenCalled();
});

test.each([5, 20, 2500, 2501, 20882])("all %i articles use criteria without client-side pagination", total => {
  const selection = { ...base, all: true, groups: [] };
  render(view(selection, total));
  play();
  expect(onOpen).toHaveBeenCalledWith({ kind: "scope", selection, total });
  expect(browse).not.toHaveBeenCalled();
});

test("headword search retains its exclusions and filters without reading pages", () => {
  const selection = { ...base, all: true, query: "reiz", category: "headwords" as const };
  render(view(selection));
  play();
  expect(onOpen).toHaveBeenCalledWith({ kind: "scope", selection, total: 2 });
  expect(search).not.toHaveBeenCalled();
});

test("an empty selection never falls back to all words", () => {
  const { rerender } = render(view({ ...base, groups: [] }));
  play();
  rerender(view({ ...base, all: true }, 1));
  play();
  expect(onOpen).not.toHaveBeenCalled();
});

const onTrainSelection = vi.fn();
function Library({ active = false, filtered = true, language = "nl" }: {
  active?: boolean;
  filtered?: boolean;
  language?: string;
}) {
  const list = { ...collection, type: "user" as const };
  const [state, setState] = React.useState<DictionarySearchTabState>(() => ({
    ...createDictionarySearchTabState(), languageCode: language, applyListFilter: filtered,
    ...(filtered ? { collectionId: list.id, entryFilters: { parts: ["noun" as const], article: null } } : {}),
  }));
  return <WordGamesContext.Provider value={{ onOpen, active }}>
    <DictionarySearchTab open userId="u" language={language} interfaceLanguage="en" translationLang={null}
      viewedListId={list.id} viewedListName={list.name} viewedList={list} userLists={[list]}
      onTrainSelection={onTrainSelection} searchState={state} onSearchStateChange={setState} reloadLists={async () => {}} notifyListsUpdated={() => {}} />
  </WordGamesContext.Provider>;
}

function mockLibraryPage() {
  browse.mockResolvedValue({
    groups: [multiSenseBankGroup], nextGroupCursor: null, selectedTierComplete: true,
    librarySearch: { totalGroups: 1, totalMeanings: 1, matchingEntryIds: [furnitureEntry.entryId] },
  });
}

test("Library plays the full dictionary without requiring manual selection or downloaded pages", async () => {
  browse.mockResolvedValue({
    groups:[multiSenseBankGroup], nextGroupCursor:"later", selectedTierComplete:true,
    librarySearch:{totalGroups:20000, totalMeanings:20882, matchingEntryIds:[furnitureEntry.entryId]},
  });
  render(<Library filtered={false}/>);
  fireEvent.click(await screen.findByRole("button", {name:"Game"}));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({
    kind:"scope", total:20000, selection:expect.objectContaining({all:true, groups:[], language:"nl"}),
  }));
  expect(browse).toHaveBeenCalledOnce();
});

test("hide the game shortcut for other languages", async () => {
  mockLibraryPage();
  render(<Library filtered={false} language="de"/>);
  await screen.findByRole("button", {name:"1 article"});
  expect(screen.queryByRole("button", {name:"Game"})).toBeNull();
});

test("Game and Train respect the active filter, explicit selection and count menu", async () => {
  mockLibraryPage();
  const {rerender}=render(<Library/>);
  fireEvent.click(await screen.findByRole("button", {name:"Game"}));
  const scope={kind:"scope", total:1, selection:expect.objectContaining({
    all:true, groups:[], material:base.material, filters:expect.objectContaining({parts:["noun"]}),
  })};
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining(scope));
  expect(browse).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", {name:"Train"}));
  expect(onTrainSelection).toHaveBeenCalledWith(expect.objectContaining({
    start:{title:collection.name}, languageCode:"nl", material:expect.objectContaining({materialMode:"collection", listValue:"user:c", partOfSpeech:["zn"]}),
  }));
  expect(screen.queryByRole("button",{name:"Set up training"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"1 article"}));
  fireEvent.click(screen.getByRole("menuitem", {name:"Set up training with these words"}));
  const {start,...selection}=onTrainSelection.mock.calls[0][0];
  expect(start).toBeTruthy();
  expect(onTrainSelection).toHaveBeenLastCalledWith(selection);
  fireEvent.click(screen.getByRole("button", {name:"1 article"}));
  fireEvent.click(screen.getByRole("menuitem", {name:"Select articles"}));
  expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
  expect(screen.getByRole("button",{name:"Game"})).toBeDisabled();
  fireEvent.click(screen.getByTestId("library-headword-group-"+multiSenseBankGroup.headwordGroupId));
  const articles={all:false,groups:[multiSenseBankGroup.headwordGroupId]};
  fireEvent.click(screen.getByRole("button", {name:"Game"}));
  expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({
    kind:"scope",total:1,selection:expect.objectContaining({...articles,material:base.material}),
  }));
  fireEvent.click(screen.getByRole("button",{name:"Train"}));
  expect(onTrainSelection.mock.lastCall?.[0].material.librarySelection).toMatchObject({articles});
  rerender(<Library active/>);
  rerender(<Library/>);
  expect(screen.getByRole("button", {name:"Game"})).toBeEnabled();
  expect(screen.getByRole("button", {name:/Reizen.*noun/i})).toBeTruthy();
});

test("the authorized game index cannot add siblings that were not in the Library filter", async () => {
  const { loadGameLibrary } = await import("@/app/games/library");
  const { matchesMeaning } = await import("@/app/games/matchedEntries");
  const source = { kind:"scope" as const, selection:{...base, groups:[multiSenseBankGroup.headwordGroupId]}, total:2 };
  const scope={total:2,articleCount:1,meaningCount:1,entryIds:[financeEntry.entryId]};
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok:true,json:async()=>scope}));
  try {
    const index = await loadGameLibrary("u", new AbortController().signal, {kind:"scope"}, source);
    expect(index.words).toEqual([]);
    const ids=new Set(index.scope?.entryIds);
    expect(matchesMeaning({}, {entryId:financeEntry.entryId}, ids)).toBe(true);
    expect(matchesMeaning({}, {entryId:furnitureEntry.entryId}, ids)).toBe(false);
    expect(matchesMeaning({skill:"synonym"}, {entryId:financeEntry.entryId, partnerEntryId:furnitureEntry.entryId}, ids)).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

test("Game forwards the complete 19-article filter for server-side matching", async () => {
  const groups = Array.from({length:19}, (_, index) => ({
    ...multiSenseBankGroup, headwordGroupId:"article-"+index,
    entries:[{...furnitureEntry,entryId:"match-"+index},{...financeEntry,entryId:"other-"+index}],
  }));
  const matchingEntryIds = groups.map(group => group.entries[0].entryId);
  browse.mockResolvedValue({
    groups, nextGroupCursor:null, selectedTierComplete:true,
    librarySearch:{totalGroups:19, totalMeanings:19, matchingEntryIds},
  });
  render(<Library/>);
  await screen.findByRole("button", {name:"19 articles"});
  fireEvent.click(screen.getByRole("button", {name:"Game"}));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({
    kind:"scope", total:19, selection:expect.objectContaining({all:true,groups:[],material:base.material,filters:expect.objectContaining({parts:["noun"]})}),
  })));
  expect(browse).toHaveBeenCalledOnce();
});
