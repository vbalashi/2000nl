import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { LibraryDestination } from "@/components/navigation/LibraryDestination";
import { linkedCollectionId, rememberCollectionLogin, takeCollectionLogin } from "@/lib/collections/linkedCollection";

const mock = vi.hoisted(() => ({
  summary:vi.fn(), labels:vi.fn(), details:vi.fn(), words:vi.fn(), train:vi.fn(),
}));
vi.mock("@/lib/training/listService", () => ({ fetchListSummaryById:mock.summary }));
vi.mock("@/lib/collections/useCollectionWords", () => ({useCollectionWords:mock.words}));
vi.mock("@/lib/platform/platformV2Http", () => ({platformV2AuthenticatedJsonHeaders:vi.fn().mockResolvedValue({})}));
vi.mock("@/lib/platform/platformFetchWithTimeout", () => ({platformFetchWithTimeout:mock.details}));
vi.mock("@/lib/collections/labels/client", () => ({requestLabels:mock.labels}));
vi.mock("@/components/training/library-v2/LibraryWordDetail", () => ({LibraryWordDetail:()=>null}));
vi.mock("@/components/training/wordlist/WordDetailDrawer", () => ({WordDetailDrawer:()=>null}));
vi.mock("@/components/training/wordlist/DictionarySearchTab", () => ({
  createDictionarySearchTabState: () => ({}),
  DictionarySearchTab: ({searchState, open, collectionSourceRead, collections}:{
    searchState:{collectionId?:string;applyListFilter?:boolean};open:boolean;
    collectionSourceRead?:{status:string};collections:{id:string}[];
  }) => open ? <p data-testid="words" data-status={collectionSourceRead?.status}>
    {searchState.applyListFilter ? collections.find(row=>row.id===searchState.collectionId)?.id : "unfiltered"}
  </p> : null,
}));

const id = "77777777-1111-4000-8000-000000000022";
const url = "/?destination=library&collectionId=" + id;
const collection = {id, name:"Nieuws", type:"user" as const, language_code:"nl", item_count:1};
const props = {
  userId:"owner", open:true, language:"nl", interfaceLanguage:"en" as const,
  lists:[collection], activeList:null, translationLang:"en", onReloadLists:vi.fn(),
  onTrainSelection:mock.train,
};

function videoLabels(description:string | null = "AudioFilms") {
  const names = ["YouTube","NOS+",collection.name];
  const labels = names.map((name,i) => ({id:"label"+i,name,description,parent_id:i ? "label"+(i-1) : null}));
  return {revision:1,labels,assignments:[labels[1],labels[0],labels[2]].map(label=>({collection_id:id,label_id:label.id}))};
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED","true");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED","false");
  history.replaceState({custom:"kept"}, "", url);
  mock.summary.mockResolvedValue(collection);
  mock.labels.mockResolvedValue(videoLabels());
  mock.details.mockImplementation(() => Promise.resolve(Response.json({
    id, name:collection.name, description:null, source:{originKind:"youtube",materialKind:"video",creatorName:"NOS+"},
    revision:"0", isOwner:true,
  })));
  mock.words.mockReturnValue({status:"ready",total:1,known:0,words:[
    {id:"meaning",word:"echt",definition:"really",part:"adverb",known:false},
  ]});
});
afterEach(() => {
  vi.unstubAllEnvs();
  history.replaceState({}, "", "/");
  sessionStorage.clear();
});

test("a private link opens the original library pane with its labels and hands off only this collection on Train", async () => {
  render(<LibraryDestination {...props} lists={[]} language="de"/>);
  const pane = within(await screen.findByRole("complementary",{name:"Collections"}));
  expect(await pane.findByText("echt")).toBeVisible();
  expect(mock.summary).toHaveBeenCalledWith(expect.objectContaining({userId:"owner",listId:id,listType:"user"}));
  expect(mock.words).toHaveBeenCalledWith(expect.objectContaining({id,kind:"user",language:"nl",owner:"owner"}));
  expect(history.state.custom).toBe("kept");
  expect(location.search).toBe("?destination=library");
  expect(pane.getByRole("heading",{name:"YouTube / NOS+ Nieuws"})).toBeVisible();
  fireEvent.click(pane.getByRole("button",{name:"About"}));
  expect(pane.getByText("YouTube / NOS+ / Nieuws")).toBeVisible();
  expect(mock.train).not.toHaveBeenCalled();
  fireEvent.click(pane.getByRole("button",{name:"Train"}));
  expect(mock.train).toHaveBeenCalledWith(expect.objectContaining({
    languageCode:"nl", start:{title:"Nieuws"},
    material:expect.objectContaining({materialMode:"collection",listValue:"user:"+id}),
  }));
});

test("the linked collection shows only the scroll hints for available directions", async () => {
  render(<LibraryDestination {...props}/>);
  await screen.findByText("echt");
  const pane = screen.getByRole("complementary",{name:"Collections"});
  const view = within(pane).getByRole("group",{name:"Nieuws"});
  const hints = () => [...pane.querySelectorAll("[data-scroll-affordance]")]
    .map(node => node.getAttribute("data-scroll-affordance"));
  expect(hints()).toEqual([]);
  Object.defineProperties(view,{clientHeight:{value:300},scrollHeight:{value:700}});
  fireEvent.scroll(view);
  expect(hints()).toEqual(["bottom"]);
  fireEvent.scroll(view,{target:{scrollTop:150}});
  expect(hints()).toEqual(["top","bottom"]);
  fireEvent.scroll(view,{target:{scrollTop:400}});
  expect(hints()).toEqual(["top"]);
});

test("the catalog shows the ordered video parents only, including after closing the mobile pane", async () => {
  render(<LibraryDestination {...props}/>);
  await screen.findByText("echt");
  const pane = within(screen.getByRole("complementary",{name:"Collections"}));
  fireEvent.click(pane.getByRole("button",{name:"Collections"}));
  const row = (await screen.findByText("1 meaning · YouTube / NOS+")).closest("article")!;
  expect(within(row).getByRole("button",{name:"Nieuws"})).toBeVisible();
  expect(row.closest("[data-overview-scroll]")).toHaveAccessibleName("All collections");
  expect(row.querySelector("p")?.textContent).toBe("1 meaning · YouTube / NOS+");
});

test("handmade labels are left in the original order even if their names match a video", async () => {
  mock.labels.mockResolvedValue(videoLabels(null));
  render(<LibraryDestination {...props}/>);
  expect(await screen.findByText("1 meaning · NOS+ / YouTube / Nieuws")).toBeInTheDocument();
});

test("when collection organization is disabled, opens Words with the same list filter", async () => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED","false");
  render(<LibraryDestination {...props} lists={[]} language="de"/>);
  expect(await screen.findByTestId("words")).toHaveTextContent(id);
  expect(screen.getByTestId("words")).not.toHaveAttribute("data-status");
  expect(mock.train).not.toHaveBeenCalled();
});

test.each([null, {...collection,ownership:"received"}, {...collection,id:"another"}])(
  "an unavailable or foreign list does not fall back to all words or a different collection", async row => {
    mock.summary.mockResolvedValue(row);
    render(<LibraryDestination {...props}/>);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByTestId("words")).toBeNull();
    expect(mock.details).not.toHaveBeenCalled();
    expect(mock.words).not.toHaveBeenCalled();
    expect(mock.train).not.toHaveBeenCalled();
  },
);

test("switching accounts discards a pending read and does not replay the incoming link", async () => {
  let finish!:(value: typeof collection)=>void;
  mock.summary.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  const view = render(<LibraryDestination {...props}/>);
  view.rerender(<LibraryDestination {...props} userId="other" lists={[]}/>);
  await act(async () => finish(collection));
  expect(mock.summary).toHaveBeenCalledOnce();
  expect(screen.getByTestId("words")).toHaveTextContent("unfiltered");
  expect(mock.details).not.toHaveBeenCalled();
});

test("only a single private collection UUID at the library destination can be resumed", () => {
  for (const invalid of ["?collectionId="+id, url+"&collectionId="+id, url+"&destination=library",
    "/collections/example"+url.slice(1), "/?destination=library&collectionId=//elsewhere"]) {
    expect(linkedCollectionId(new URL(invalid,location.origin))).toBeUndefined();
  }
  rememberCollectionLogin("//elsewhere");
  expect(takeCollectionLogin()).toBeUndefined();
  rememberCollectionLogin(id);
  expect(takeCollectionLogin()).toBe(url);
  expect(takeCollectionLogin()).toBeUndefined();
});
