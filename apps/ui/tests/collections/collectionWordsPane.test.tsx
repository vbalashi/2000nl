import React from "react";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CollectionWordsPane } from "@/components/library/organization/CollectionWordsPane";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { containsCollectionWord } from "@/lib/collections/collectionWords";

const mock = vi.hoisted(() => ({read:vi.fn(), account:vi.fn(), mobile:vi.fn()}));
vi.mock("@/lib/collections/useCollectionWords", () => ({
  useCollectionWords:mock.read, containsCollectionWord:(...args:Parameters<typeof containsCollectionWord>) => containsCollectionWord(...args),
}));
vi.mock("@/components/practice/material/AccountMaterialProvider", () => ({useAccountMaterial: mock.account}));
vi.mock("@/components/training/wordlist/useLibraryMobile", () => ({useLibraryMobile:mock.mobile}));
vi.mock("@/components/training/library-v2/LibraryWordDetail", () => ({
  LibraryWordDetail:({entryId}:{entryId:string}) => <article>{entryId}</article>,
}));
vi.mock("@/components/training/wordlist/WordDetailDrawer", () => ({
  WordDetailDrawer:({selection,onClose}:{selection:{entryId:string};onClose:()=>void}) =>
    <button onClick={onClose}>Drawer {selection.entryId}</button>,
}));
const words = Array.from({length:24},(_,i) => ({
  id:"meaning-"+i, groupId:"article-"+Math.floor(i / 2), dictionaryId:"dictionary", word:i < 2 ? "bank" : "woord "+i,
  part:"noun", definition:i === 0 ? "seat" : i === 1 ? "money" : "meaning "+i, known:i % 3 === 0,
}));
const ready = {status:"ready",total:24,known:8,words,retry:vi.fn()};
const collection = {id:"collection",type:"user" as const,name:"Lesson"};
const browser = {collection, active:true, userId:"owner",language:"nl",onViewWords:vi.fn(),onTrainSelection:vi.fn()};
const panel = {
  details:{id:collection.id,name:collection.name,description:null,itemCount:999,revision:"1",source:null,
    sourceStatus:"not-specified" as const,capabilities:{canEditDetails:true,canEditSource:true,canEditLabels:true},persistence:"saved" as const},
  locale:"en" as const, labelNames:[],isShared:false,onSave:vi.fn(),onOpen:vi.fn(),onLabels:vi.fn(),onClose:vi.fn(),
};
const games = {active:false,onOpen:vi.fn()};
const view = (props: React.ComponentProps<typeof CollectionWordsPane>["panel"]=panel) =>
  <WordGamesContext.Provider value={games}><CollectionWordsPane browser={browser} panel={props}/></WordGamesContext.Provider>;
const click = (name:string) => fireEvent.click(screen.getByRole("button",{name}));
beforeAll(() => {
  HTMLDialogElement.prototype.showModal=function(){this.setAttribute("open","");};
  HTMLDialogElement.prototype.close=function(){this.removeAttribute("open");};
});
beforeEach(() => {
  vi.clearAllMocks();
  mock.read.mockReturnValue(ready);
  mock.mobile.mockReturnValue(false);
  mock.account.mockReturnValue({userId:"owner",status:"ready",snapshot:{revision:1,document:{learningLanguages:[{code:"nl",paused:false}]}},catalog:[]});
});

test("a single exact search survives About and goes to Words, Training and Game without its neighbouring meaning", () => {
  render(view());
  expect(screen.getByText("24 meanings")).toBeVisible();
  expect(screen.queryByText("999 meanings")).toBeNull();
  click("Remaining 16");
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"  BanK  "}});
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("money")).toBeVisible();
  expect(screen.queryByText("seat")).toBeNull();
  click("About");
  expect(screen.queryByText("Not specified")).toBeNull();
  expect(screen.getByRole("button",{name:"Add details"})).toBeVisible();
  click("Add labels");
  expect(panel.onLabels).toHaveBeenCalledOnce();
  click("About");
  expect(screen.getByRole("button",{name:"Remaining 16"})).toHaveAttribute("aria-pressed","true");
  click("View in Words");
  click("Train");
  click("Game");
  const scope={progress:"remaining",contains:"BanK"};
  expect(browser.onViewWords).toHaveBeenCalledWith(collection,scope);
  expect(browser.onTrainSelection.mock.calls[0][0]).toMatchObject({languageCode:"nl",material:{listValue:"user:collection",librarySelection:{languageCode:"nl",query:"",...scope}}});
  expect(games.onOpen.mock.calls[0][0]).toMatchObject({kind:"scope",total:1,selection:{all:true,groups:[],language:"nl",material:{kind:"collection",collectionType:"user",id:"collection",...scope}}});
});

test("the article targets the exact meaning and closes one layer without resetting search", () => {
  render(view());
  click("Known 8");
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"bank"}});
  fireEvent.click(screen.getByText("seat"));
  expect(screen.getByRole("article")).toHaveTextContent("meaning-0");
  fireEvent.keyDown(screen.getByRole("article"),{key:"Escape"});
  expect(screen.getByRole("searchbox")).toHaveValue("bank");
  expect(screen.queryByText("money")).toBeNull();
  expect(panel.onClose).not.toHaveBeenCalled();
});

test("an open phone drawer keeps its exact meaning after Known changes and then exposes the empty filter", () => {
  mock.mobile.mockReturnValue(true);
  const page = render(view());
  click("Remaining 16");
  fireEvent.click(screen.getByText("money"));
  mock.read.mockReturnValue({...ready,known:24,words:words.map(row=>({...row,known:true}))});
  page.rerender(view());
  click("Drawer meaning-1");
  expect(screen.getByText("No matching words")).toBeVisible();
  expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
  click("Clear search and filters");
  expect(screen.getAllByRole("listitem")).toHaveLength(24);
});

test("a received collection discloses only populated source fields and hides author commands", () => {
  render(view({...panel,isReceived:true,details:{...panel.details,description:"A lesson",capabilities:{
    canEditDetails:false,canEditLabels:true,canEditSource:false},sourceStatus:"available",source:{
      materialKind:"video",originKind:"youtube",materialTitle:"Video title",creatorName:null,publishedOn:null,url:"https://example.com",fileName:null,
    }}}));
  expect(mock.read).toHaveBeenCalledWith(expect.objectContaining({kind:"received",language:"nl",owner:"owner"}));
  expect(screen.getByText("Read only")).toBeVisible();
  expect(screen.queryByText("Video title")).toBeNull();
  click("About");
  expect(screen.getByText("Video title")).toBeVisible();
  expect(screen.getByRole("link",{name:"Open source"})).toHaveAttribute("href","https://example.com");
  expect(screen.queryByText("Not specified")).toBeNull();
  expect(screen.queryByText("Edit details")).toBeNull();
  expect(screen.getByRole("button",{name:"Add labels"})).toBeVisible();
});

test("the editor uses the revisioned per-field save and returns to the same words", () => {
  render(view());
  click("Known 8");click("About");click("Add details");
  const editor=within(screen.getByRole("dialog",{name:"Edit details"}));
  fireEvent.click(editor.getByRole("button",{name:"Edit Description"}));
  fireEvent.change(editor.getByRole("textbox",{name:"Description"}),{target:{value:"New lesson"}});
  fireEvent.submit(editor.getByRole("form"));
  expect(panel.onSave).toHaveBeenCalledWith({description:"New lesson"},"1");
  expect(screen.getAllByRole("listitem")).toHaveLength(8);
});

test("the unscoped legacy browser asks before dropping a filter", () => {
  mock.account.mockReturnValue(null);
  render(view());
  click("Known 8");click("View in Words");
  expect(browser.onViewWords).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"View in Words"}));
  expect(browser.onViewWords).toHaveBeenCalledWith(collection);
});

test("an unavailable, failed or pending read never becomes a zero and never launches a session", () => {
  mock.read.mockReturnValue({status:"loading"});
  const page=render(view());
  expect(screen.queryByText("0 meanings")).toBeNull();
  expect(screen.getByRole("button",{name:"Train"})).toBeDisabled();
  mock.read.mockReturnValue({status:"error",retry:ready.retry});
  page.rerender(view());
  click("Retry"); expect(ready.retry).toHaveBeenCalledOnce();
  mock.read.mockReturnValue({status:"unavailable"});
  page.rerender(view());
  expect(screen.getByRole("alert")).toHaveTextContent("no longer available");
  expect(screen.queryByRole("button",{name:"View in Words"})).toBeNull();
  expect(screen.queryByText("Lesson")).toBeNull();
  mock.read.mockReturnValue({...ready,words:[],total:0,known:0});
  page.rerender(view());
  expect(screen.getByText("No words in this collection.")).toBeVisible();
  expect(screen.getByRole("button",{name:"Game"})).toBeDisabled();
});

test("the render limit never truncates counts, game scope or the search index", () => {
  const long = Array.from({length:115}, (_,i) => ({
    ...words[0],word:"record "+i,id:"meaning-"+i,groupId:"entry-"+i,known:false,
  }));
  mock.read.mockReturnValue({...ready,words:long,total:115,known:0});
  render(view());
  expect(screen.getAllByRole("listitem")).toHaveLength(100);
  expect(screen.getByRole("button",{name:"All 115"})).toBeVisible();
  click("Game");
  expect(games.onOpen.mock.calls[0][0].total).toBe(115);
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"record 114"}});
  expect(screen.getByText("record 114")).toBeVisible();
});
