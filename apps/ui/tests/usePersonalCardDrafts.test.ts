import {act, renderHook} from "@testing-library/react";
import {expect, test} from "vitest";
import {prepareImportCollection} from "@/components/training/wordlist/dictionarySearchTabState";
import {usePersonalCardDrafts} from "@/components/training/wordlist/usePersonalCardDrafts";

test("a late save completes only its own draft even after another draft opens",()=>{
  const {result, rerender} = renderHook(({user})=>usePersonalCardDrafts(user,"nl"),{initialProps:{user:"draft-owner"}});
  const first = {sessionKey:"first", word:"bank", definition:"a", partOfSpeech:null};
  const second = {...first,sessionKey:"second",definition:"b"};
  act(()=>result.current.open(first));
  const finishFirst = result.current.remove;
  act(()=>result.current.open(second));
  act(()=>finishFirst(first.sessionKey));
  expect(result.current.drafts).toEqual([second]);
  expect(result.current.active).toEqual(second);
  rerender({user:"someone-else"});
  expect(result.current.drafts).toEqual([]);
  rerender({user:"draft-owner"});
  expect(result.current.active).toBeNull();
  expect(result.current.drafts).toEqual([second]);
});

test("a fresh draft persists the immutable request synchronously and restores the same sense after reload",()=>{
  const owner="recovery-owner";
  const view=renderHook(()=>usePersonalCardDrafts(owner,"nl"));
  const draft={sessionKey:"old-draft",word:"proef",definition:"test",partOfSpeech:null};
  act(()=>view.result.current.open(draft));
  const request={requestId:"receipt-id",changeArticleHeader:true,expectedRevision:null,
    languageCode:"nl",headword:"proef",senses:[{definition:"test"}]};
  const patch={initialSenses:[{key:"sense",definition:"test",dirty:true}],pending:{senseKey:"sense",request}};
  act(()=>{
    view.result.current.checkpoint(draft.sessionKey,patch);
    expect(JSON.parse(sessionStorage.getItem('2000nl.personal-card-drafts.v1.["recovery-owner","nl"]')!)[0]).toMatchObject(patch);
  });
  view.unmount();
  const reopened=renderHook(()=>usePersonalCardDrafts(owner,"nl"));
  expect(reopened.result.current.drafts).toEqual([{...draft,...patch}]);
});

test("selected passage drafts share a shelf with manual edits and reopen in the requested order", () => {
  const view = renderHook(({ owner, language }) => usePersonalCardDrafts(owner, language), {
    initialProps: { owner: "passage-owner", language: "nl" },
  });
  const manual = { sessionKey: "manual", word: "mijn", definition: "My unfinished card", partOfSpeech: null };
  const first = { ...manual, sessionKey: "one", word: "boot", definition: "A boat" };
  const second = { ...manual, sessionKey: "two", word: "zeil", definition: "A sail" };
  act(() => view.result.current.open(manual));
  act(() => view.result.current.openMany([first, second]));
  expect(view.result.current.drafts).toEqual([first, second, manual]);
  expect(view.result.current.active).toEqual(first);
  act(() => view.result.current.update(first.sessionKey, { word: "Edited boat" }));
  act(() => view.result.current.openMany([second, first, second]));
  expect(view.result.current.active).toEqual(second);
  act(() => view.result.current.openMany([first]));
  expect(view.result.current.active?.word).toBe("Edited boat");
  expect(view.result.current.drafts).toHaveLength(3);
  view.rerender({ owner: "different-owner", language: "nl" });
  expect(view.result.current.drafts).toEqual([]);
  view.rerender({ owner: "passage-owner", language: "fr" });
  expect(view.result.current.drafts).toEqual([]);
  view.rerender({ owner: "passage-owner", language: "nl" });
  expect(view.result.current.drafts.map(draft => draft.word)).toEqual(["Edited boat", "zeil", "mijn"]);
});

test("confirmed import entries reopen by ID within the original language and account", () => {
  const {result, rerender} = renderHook(({user}) => usePersonalCardDrafts(user,"nl"), {initialProps:{user:"import-owner"}});
  act(() => result.current.markImportSaved("key", "exact-entry"));
  rerender({user:"another-owner"});
  expect(result.current.savedImport("key")).toBeUndefined();
  rerender({user:"import-owner"});
  expect(result.current.savedImport("key")).toBe("exact-entry");
});

test("reopening an existing local draft can attach its import destination without replacing its edits", () => {
  const {result} = renderHook(() => usePersonalCardDrafts("legacy-import", "nl"));
  const draft = {sessionKey:"same-turn-word",word:"edited",definition:"mine",partOfSpeech:null};
  const importCollection = {importId:"turn",itemKey:"original",name:"Watersport",source:"web" as const};
  act(() => result.current.open(draft));
  act(() => result.current.openMany([{...draft,word:"original",importCollection}]));
  expect(result.current.active).toMatchObject({...draft,importCollection});
});

test("web import metadata contains only a public page address and a bounded material title", () => {
  const target = {name:" Web ",source:"web" as const,materialTitle:"A".repeat(420)};
  expect(prepareImportCollection({...target,url:"https://site.test/a?token=private#section"}, "turn", "  VeEr  ")).toEqual({
    importId:"turn",itemKey:"veer",name:"Web",source:"web",materialTitle:"A".repeat(300),url:"https://site.test/a",
  });
  expect(prepareImportCollection({...target,url:"https://me:password@site.test/a"}, "turn", "  VeEr  ").url).toBeUndefined();
  expect(prepareImportCollection({...target,source:"text",url:"https://site.test/a"}, "turn", "  VeEr  ").url).toBeUndefined();
});

test("restores the original import key for a renamed draft and its pending request in a copied tab", () => {
  const key = '2000nl.personal-card-drafts.v1.["old-tab","nl"]';
  const sessionKey = JSON.stringify(["passage","batch","fiets"]);
  const target = {importId:"batch",name:"Mijn les",source:"web"};
  sessionStorage.setItem(key,JSON.stringify([{sessionKey,word:"edited",definition:"mine",importCollection:target,
    pending:{senseKey:sessionKey,request:{requestId:"previous",importCollection:target}}}]));
  const {result} = renderHook(() => usePersonalCardDrafts("old-tab","nl"));
  expect(result.current.drafts[0]).toMatchObject({word:"edited",importCollection:{itemKey:"fiets"},
    pending:{request:{requestId:"previous",importCollection:{itemKey:"fiets"}}}});
});

test("unsent questions never follow a deleted draft or a different account", () => {
  const view = renderHook(({user}) => usePersonalCardDrafts(user, "nl"), {initialProps: {user:"first"}});
  const shelf = () => view.result.current;
  const draft = {sessionKey:"same-key", word:"huis", definition:"", partOfSpeech:null};
  act(() => shelf().open(draft));
  shelf().questionDrafts!.set("sense", {draft:"private"});
  act(() => shelf().remove(draft.sessionKey));
  act(() => shelf().open(draft));
  expect(shelf().questionDrafts?.size).toBe(0);
  shelf().questionDrafts!.set("sense", {draft:"another question"});
  view.rerender({user:"second"});
  act(() => shelf().open(draft));
  expect(shelf().questionDrafts?.size).toBe(0);
});
