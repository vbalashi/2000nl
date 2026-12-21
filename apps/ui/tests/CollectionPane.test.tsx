import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { EditorialCatalog } from "@/components/library/catalog/EditorialCatalog";
import { catalogCopy } from "@/components/library/catalog/copy";
import { getUiMessages } from "@/lib/uiMessages";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { fetchPlatformV2LibraryGroupPage, type PlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import { multiSenseBankGroup } from "./platformV2LibraryFixture";

vi.mock("@/lib/platform/platformV2LibraryClient", () => ({ fetchPlatformV2LibraryGroupPage: vi.fn() }));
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
function setup() {
  let resize: (width: number) => void = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: (entries: unknown[]) => void) {
      resize = width => callback([{contentRect:{width}}]);
    }
    observe() { resize(820); }
    disconnect() {}
  });
  const open = vi.fn();
  const view = render(<CollectionPreviewProvider value={preview}>
    <EditorialCatalog lists={lists} locale="en" language="nl" previewUserId="owner" onOpen={open}/>
  </CollectionPreviewProvider>);
  return { ...view, open, resize: (width:number) => act(() => resize(width)) };
}

afterEach(() => { vi.unstubAllGlobals(); fetchPage.mockReset(); });

test("wide Picks reads every scoped page, expands only matching senses and hands off explicitly", async () => {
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
  expect(screen.getByText(/een instelling/)).toBeVisible();
  expect(screen.queryByText(/een zitmeubel/)).toBeNull();
  expect(open).not.toHaveBeenCalled();
  const opener = screen.getByRole("button",{name:/One/, pressed:true});
  fireEvent.click(screen.getByRole("button",{name:catalogCopy("en").open}));
  expect(open).toHaveBeenCalledWith(lists[0],opener);
});

test("late rows cannot overwrite the next selection, a failed request can retry, narrow clicks still open Words", async () => {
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
  expect(screen.queryByText("current")).toBeNull();
  const opener = screen.getByRole("button",{name:/Two/});
  fireEvent.click(opener);
  expect(open).toHaveBeenCalledWith(lists[1],opener);
});
