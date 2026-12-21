import { within, act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { EditorialCatalog } from "@/components/library/catalog/EditorialCatalog";
import { catalogCopy } from "@/components/library/catalog/copy";
import { getUiMessages } from "@/lib/uiMessages";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { fetchPlatformV2LibraryGroupPage, type PlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import { multiSenseBankGroup } from "./platformV2LibraryFixture";

vi.mock("@/lib/platform/platformV2LibraryClient", () => ({ fetchPlatformV2LibraryGroupPage: vi.fn() }));
const detail = vi.hoisted(() => vi.fn((_props: unknown) => <div data-testid="article"><dialog open>Collections</dialog></div>));
vi.mock("@/components/training/library-v2/LibraryWordDetail", () => ({LibraryWordDetail: detail}));
const fetchPage = vi.mocked(fetchPlatformV2LibraryGroupPage);
const lists = ["One","Two"].map(name => ({
  id: name, name, language_code: "nl", type: "curated" as const, description: "A1 · Winkelen",
  item_count: 2, available_item_count: 2,
}));
const preview = {listId:"One", title:"One", language:"nl", level:"A1", count:2, slug:"dilum-nl-supermarkt", version:"v1"};
function page(word: string, nextGroupCursor: string | null = null): PlatformV2LibraryGroupPage {
  return {
    groups:[{...multiSenseBankGroup, headwordGroupId:word, header:{...multiSenseBankGroup.header, text:word}}],
    selectedTierComplete:true, nextGroupCursor,
    librarySearch:{totalGroups:2, matchingEntryIds:["entry-bank-finance"]},
  };
}
function setup(locale: "ru" | "en" = "en") {
  let resize: (width: number) => void = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: (entries: unknown[]) => void) {
      resize = width => callback([{contentRect:{width}}]);
    }
    observe() { resize(820); }
    disconnect() {}
  });
  const open = vi.fn();
  const practice = vi.fn();
  const view = render(<CollectionPreviewProvider value={preview}>
    <EditorialCatalog lists={lists} locale={locale} language="nl" translationLang="ru" onPracticeFeatured={practice} previewUserId="owner" onOpen={open}/>
  </CollectionPreviewProvider>);
  return { ...view, open, practice, resize: (width:number) => act(() => resize(width)) };
}

afterEach(() => { vi.unstubAllGlobals(); fetchPage.mockReset(); });

test("wide Picks reads every scoped page, opens all meanings at the matching sense and hands off explicitly", async () => {
  fetchPage.mockResolvedValueOnce(page("bank","next")).mockResolvedValueOnce(page("other"));
  const {container, open} = setup();
  expect(container.querySelector("img")?.getAttribute("src")).toContain("slug=dilum-nl-supermarkt");
  expect(container.querySelector("li img")).toBeNull();
  await screen.findByText("other");
  expect(fetchPage).toHaveBeenLastCalledWith(expect.objectContaining({
    expectedUserId:"owner", contentLanguageCode:"nl", cursor:"next",
    libraryScope:expect.objectContaining({material:{kind:"collection",id:"One",collectionType:"curated"}}),
  }));
  fireEvent.click(screen.getByText("bank"));
  expect(detail.mock.calls.at(-1)?.[0]).toMatchObject({
    entryId:"entry-bank-finance", headword:"bank", currentCollection:lists[0],
    translationTargetLanguageCode:"ru", initialGroup:{entries:multiSenseBankGroup.entries},
  });
  fireEvent.keyDown(screen.getByRole("dialog"), {key:"Escape"});
  expect(screen.getByTestId("article")).toBeVisible();
  fireEvent.keyDown(screen.getByTestId("article"), {key:"Escape"});
  expect(open).not.toHaveBeenCalled();
  const opener = screen.getByRole("button",{name:/One/, pressed:true});
  fireEvent.click(screen.getByRole("button",{name:catalogCopy("en").open}));
  expect(open).toHaveBeenCalledWith(lists[0],opener);
});

test("late rows cannot overwrite the next selection, a failed request can retry, narrow clicks preview and return before explicit handoff", async () => {
  let finish!: (value:PlatformV2LibraryGroupPage) => void;
  fetchPage.mockReturnValueOnce(new Promise(resolve => {finish=resolve;}))
    .mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(page("current"));
  const {open, resize} = setup();
  await waitFor(() => expect(fetchPage).toHaveBeenCalledOnce());
  const signal = fetchPage.mock.calls[0][0].signal;
  fireEvent.click(screen.getByRole("button",{name:/Two/}));
  expect(signal?.aborted).toBe(true);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:getUiMessages("en").librarySearch.retry}));
  await screen.findByText("current");
  await act(async () => finish(page("outdated")));
  expect(screen.queryByText("outdated")).toBeNull();
  expect(screen.getByText("current")).toBeVisible();
  expect(fetchPage.mock.calls[2][0].libraryScope?.material?.id).toBe("Two");
  expect(open).not.toHaveBeenCalled();
  resize(390);
  expect(screen.getByText("current")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Back"}));
  const opener = screen.getByRole("button",{name:/Two/});
  fireEvent.click(opener);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:catalogCopy("en").open}));
  expect(open).toHaveBeenCalledWith(lists[1],opener);
});


test("the cover uses the existing practice action without opening Words", () => {
  const {open, practice} = setup("ru");
  const cover = screen.getByRole("region", {name:"One"});
  expect(practice).not.toHaveBeenCalled();
  fireEvent.click(within(cover).getByRole("button", {name:/One/}));
  expect(practice).toHaveBeenCalledWith(preview);
  expect(open).not.toHaveBeenCalled();
});
