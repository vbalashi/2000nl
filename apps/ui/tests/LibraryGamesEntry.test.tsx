import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { CollectionGamesEntry, SelectionGamesEntry } from "@/components/training/wordlist/LibraryGamesEntry";
import type { GameSelection } from "@/components/training/wordlist/libraryGameSelection";
import { DictionarySearchTab, createDictionarySearchTabState, type DictionarySearchTabState } from "@/components/training/wordlist/DictionarySearchTab";
import { furnitureEntry, multiSenseBankGroup } from "./platformV2LibraryFixture";

const { browse, search } = vi.hoisted(() => ({ browse: vi.fn(), search: vi.fn() }));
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
const first = { headwordGroupId: "a", headword: "op reis gaan", meaningCount: 1 };
const second = { headwordGroupId: "b", headword: "reizen", meaningCount: 1 };
const view = (selection: GameSelection, rows = [first], active = false) =>
  <WordGamesContext.Provider value={{ onOpen, active }}>
    <SelectionGamesEntry userId="u" locale="ru" selection={selection} total={2} rows={rows} ready/>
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

test("explicit selection survives paging and returning, keeping multiword titles and IDs aligned", async () => {
  const { rerender } = render(view(base));
  const checked = { ...base, groups: ["b", "a"] };
  rerender(view(checked, [second]));
  play();
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith({
    kind: "selection", articleIds: ["b", "a"], words: ["reizen", "op reis gaan"],
  }));
  rerender(view(checked, [second], true));
  rerender(view(checked, [second]));
  play();
  await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(2));
  expect(browse).not.toHaveBeenCalled();
  expect(search).not.toHaveBeenCalled();
});

test("select-all over a filtered collection uses all pages, excluding unchecked articles", async () => {
  browse.mockResolvedValueOnce({ groups: [{ headwordGroupId: "a", header: { text: "op reis gaan" }, senseCount: 1 }], nextGroupCursor: "p2" })
    .mockResolvedValueOnce({ groups: [{ headwordGroupId: "b", header: { text: "reizen" }, senseCount: 1 }], nextGroupCursor: null });
  render(view({ ...base, all: true }));
  play();
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ kind: "selection", articleIds: ["b"], words: ["reizen"] }));
  expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({
    expectedUserId: "u", contentLanguageCode: "nl", cursor: "p2",
    libraryScope: { dictionaryIds: null, filters: base.filters, material: base.material },
  }));
});

test("select-all across search results deduplicates by ID, even across a cursor boundary", async () => {
  const hit = { headwordGroupId: "a", entry: { headword: "reizen" } };
  search.mockResolvedValueOnce({ items: [hit], page: { hasMore: true, nextCursor: "p2" } })
    .mockResolvedValueOnce({ items: [hit, { ...hit, headwordGroupId: "b" }], page: { hasMore: false, nextCursor: null } });
  render(view({ ...base, groups: [], all: true, query: " reiz ", category: "headwords" }));
  play();
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ kind: "selection", articleIds: ["a", "b"], words: ["reizen", "reizen"] }));
  expect(search).toHaveBeenLastCalledWith(expect.objectContaining({
    userId: "u", query: "reiz", material: base.material, filters: base.filters,
  }), "headwords", "p2");
});

test("a stale count cannot silently start a partial or unfiltered game", async () => {
  browse.mockResolvedValue({ groups: [], nextGroupCursor: null });
  render(view({ ...base, all: true }));
  play();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(onOpen).not.toHaveBeenCalled();
});

test("changing the selection cancels a late result", async () => {
  browse.mockImplementation(() => new Promise(() => {}));
  const { rerender } = render(view({ ...base, all: true }));
  play();
  await waitFor(() => expect(browse).toHaveBeenCalledOnce());
  rerender(view(base));
  expect(browse.mock.calls[0][0].signal.aborted).toBe(true);
  expect(onOpen).not.toHaveBeenCalled();
});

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
      searchState={state} onSearchStateChange={setState} reloadLists={async () => {}} notifyListsUpdated={() => {}} />
  </WordGamesContext.Provider>;
}

function mockLibraryPage() {
  browse.mockResolvedValue({
    groups: [multiSenseBankGroup], nextGroupCursor: null, selectedTierComplete: true,
    librarySearch: { totalGroups: 1, totalMeanings: 1, matchingEntryIds: [furnitureEntry.entryId] },
  });
}

test("ordinary Dutch Library offers one visible shortcut to select, then play", async () => {
  mockLibraryPage();
  render(<Library filtered={false}/>);
  const choose = await screen.findByRole("button", { name: "Select for a game" });
  expect(screen.queryByRole("button", { name: "Play with the whole collection" })).toBeNull();
  fireEvent.click(choose);
  expect(screen.queryByRole("button", { name: "Select for a game" })).toBeNull();
  const play = screen.getByRole("button", { name: "Play with selected words" });
  expect(play).toBeDisabled();
  fireEvent.click(screen.getByTestId("library-headword-group-" + multiSenseBankGroup.headwordGroupId));
  expect(play).toBeEnabled();
  fireEvent.click(play);
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith({
    kind: "selection", articleIds: [multiSenseBankGroup.headwordGroupId], words: ["bank"],
  }));
});

test("hide the game shortcut for other languages", async () => {
  mockLibraryPage();
  render(<Library filtered={false} language={"de"}/>);
  await screen.findByRole("button", { name: "1 article" });
  expect(screen.queryByRole("button", { name: "Select for a game" })).toBeNull();
});

test("returning to the Library keeps the active collection, noun filter and checked article", async () => {
  mockLibraryPage();
  const { rerender } = render(<Library active={false}/>);
  fireEvent.click(await screen.findByRole("button", { name: "Play with the whole collection" }));
  expect(onOpen).toHaveBeenCalledWith({ kind: "collection", ...collection });
  fireEvent.click(await screen.findByRole("button", { name: "1 article" }));
  expect(screen.queryByRole("button", { name: "Select for a game" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Select articles" }));
  fireEvent.click(screen.getByTestId("library-headword-group-" + multiSenseBankGroup.headwordGroupId));
  fireEvent.click(screen.getByRole("button", { name: "Play with selected words" }));
  await waitFor(() => expect(onOpen).toHaveBeenLastCalledWith({
    kind: "selection", articleIds: [multiSenseBankGroup.headwordGroupId], words: ["bank"],
  }));
  rerender(<Library active/>);
  rerender(<Library active={false}/>);
  expect(screen.getByRole("button", { name: "Play with selected words" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Reizen.*noun/i })).toBeTruthy();
});
