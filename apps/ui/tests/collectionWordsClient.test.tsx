import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { containsCollectionWord, useCollectionCoverage, useCollectionWords } from "@/lib/collections/useCollectionWords";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import { publishPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import { parseLibraryMaterialScope } from "@/lib/platform/librarySearchScope";
import { librarySelectionToTraining } from "@/lib/vocabulary/libraryTrainingHandoff";
import { libraryTrainingCriteria, parseLibraryTrainingSelection } from "@/lib/vocabulary/selection";
import { coverRequest } from "@/components/training/pilot/useTrainingCover";
import { isTrainingSetupDraft, canonicalDraft } from "@/lib/training/setups/model";
import { availabilityRpcScope } from "@/lib/training/availability/model";
import { trainingMaterialKey } from "@/lib/training/activity/material";
import { topicDraft } from "@/components/words/progressClient";

const hints = vi.hoisted(() => vi.fn());
vi.mock("@/lib/events/userEventHints", () => ({ useUserEventHints:hints }));
vi.mock("@/lib/preferences/accountRequest", () => ({ authenticatedAccountRequest:vi.fn() }));
const request = vi.mocked(authenticatedAccountRequest);
const id = "75600000-0000-4000-8000-000000000001";
const scope = {id, kind:"user", language:"nl"} as const;
const source = {id,kind:"collection",collectionType:"user"} as const;
const coverage = {...scope, known:0, started:1, total:1};
const word = {id, word:"bank", definition:"Zitmeubel", dictionaryId:null, groupId:null, part:"zn", known:false};
const contents = {...coverage,words:[word]};
beforeEach(() => { request.mockReset(); hints.mockReset(); });

test("retains a hidden panel without refetching, revalidates marks and discards revoked results", async () => {
  request.mockResolvedValueOnce(Response.json(contents))
    .mockResolvedValueOnce(Response.json({...coverage,known:1,words:[{...word,known:true}]}))
    .mockResolvedValueOnce(new Response(null,{status:404}));
  const hook = renderHook((enabled:boolean) => useCollectionWords({...scope,owner:"one",enabled}), {initialProps:true});
  await waitFor(() => expect(hook.result.current).toMatchObject({status:"ready",known:0,words:[word]}));
  hook.rerender(false);
  act(() => publishPlatformV2CardStateChanged(id));
  expect(hook.result.current).toMatchObject({status:"ready",known:0});
  expect(request).toHaveBeenCalledTimes(1);
  hook.rerender(true);
  await waitFor(() => expect(hook.result.current).toMatchObject({status:"ready",known:1}));
  act(() => publishPlatformV2CardStateChanged());
  await waitFor(() => expect(hook.result.current).toEqual({status:"unavailable"}));
  expect(request).toHaveBeenCalledTimes(3);
});

test("starts with unknown counts, rejects late owner responses and retries failed revalidations", async () => {
  let complete!: (response:Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json(coverage));
  const hook = renderHook((owner:string) => useCollectionCoverage({...scope,owner}), {initialProps:"previous"});
  expect(hook.result.current.status).toBe("loading");
  hook.rerender("current");
  expect(request.mock.calls[0][2].signal?.aborted).toBe(true);
  await act(async () => complete(Response.json({...coverage,known:1})));
  await waitFor(() => expect(hook.result.current.status).toBe("error"));
  act(() => { if (hook.result.current.status === "error") hook.result.current.retry(); });
  await waitFor(() => expect(hook.result.current).toMatchObject({status:"ready",known:0,started:1,total:1}));
  expect(request).toHaveBeenLastCalledWith("/api/library/collection-words?id="+id+"&kind=user&language=nl&view=summary",
    "current",expect.anything());
});

test("a literal, case-insensitive collection projection survives training handoff and identity", () => {
  expect(containsCollectionWord(word," BANK ")).toBe(true);
  expect(containsCollectionWord(word,"MEUBEL")).toBe(true);
  expect(containsCollectionWord(word,"%")).toBe(false);
  const projection = {progress:"remaining",contains:"meubel"} as const;
  expect(parseLibraryMaterialScope({...source,...projection})).toEqual({...source,...projection});
  for (const bad of [{contains:"word"},{progress:"unknown"},{...projection,contains:" "},
    {...projection,contains:"x".repeat(201)},{...projection,kind:"label"}]) {
    expect(parseLibraryMaterialScope({...source,...bad})).toBeNull();
  }
  const { material } = librarySelectionToTraining({languageCode:"nl",query:"",filters:{parts:[],article:null},
    collection:{id,type:"user",...projection}});
  const draft = {...topicDraft({id, personal:true}), ...material};
  expect(parseLibraryTrainingSelection(draft.librarySelection)).toMatchObject(projection);
  expect(libraryTrainingCriteria(draft.librarySelection)).toMatchObject(projection);
  expect(parseLibraryTrainingSelection({...draft.librarySelection,labelId:id})).toBeNull();
  expect(isTrainingSetupDraft(draft)).toBe(true);
  expect(isTrainingSetupDraft({...draft,materialMode:"all-dictionaries"})).toBe(false);
  expect(availabilityRpcScope({languageCode:"nl",draft:canonicalDraft(draft)}).p_training_filter.librarySelection)
    .toMatchObject(projection);
  expect(trainingMaterialKey(draft)).toBeUndefined();
  expect(JSON.parse(coverRequest(draft,"nl",[])!).material).toEqual({...source,...projection});
});

test("rechecks membership on collection events and foreground return even when totals stay unchanged", async () => {
  const replacement = {...word,id:"75600000-0000-4000-8000-000000000002"};
  request.mockResolvedValueOnce(Response.json(contents))
    .mockResolvedValueOnce(Response.json({...contents,words:[replacement]}))
    .mockResolvedValueOnce(new Response(null,{status:404}));
  const hook = renderHook(() => useCollectionWords({...scope,owner:"one"}));
  await waitFor(() => expect(hook.result.current).toMatchObject({status:"ready",words:[word]}));
  expect(hints).toHaveBeenLastCalledWith("one",["collections.changed"],expect.any(Function));
  act(() => { hints.mock.calls[0][2](); });
  await waitFor(() => expect(hook.result.current).toMatchObject({status:"ready",words:[replacement]}));
  act(() => { window.dispatchEvent(new Event("focus")); });
  await waitFor(() => expect(hook.result.current).toEqual({status:"unavailable"}));
  hook.unmount();
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(request).toHaveBeenCalledTimes(3);
});
