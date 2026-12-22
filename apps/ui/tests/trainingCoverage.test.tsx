import { TrainingSourceResult } from "@/components/words/TrainingSourceResult";
import { act, render, screen, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import { clearTrainingAvailabilityCache } from "@/lib/training/availability/useTrainingAvailability";
import { trainingMaterialKey } from "@/lib/training/activity/material";
import { useTrainingCoverageState } from "@/lib/training/activity/useTrainingCoverage";
import { selectionDraft } from "@/lib/training/setups/selectionDraft";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { topicDraft } from "@/components/words/progressClient";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));
vi.mock("@/lib/preferences/accountRequest", () => ({ authenticatedAccountRequest:vi.fn() }));
const request = vi.mocked(authenticatedAccountRequest);
const id = "77777777-7777-4777-8777-777777777777";
const draft = topicDraft({id, personal:false});
const useCoverage = (plan:TrainingSetupDraft) => useTrainingCoverageState("learner", "nl", plan, true);

beforeEach(() => { request.mockReset(); clearTrainingAvailabilityCache(); });

test("a resumed source keeps its own size, direction, filter and membership across setup changes", () => {
  const run = selectionDraft({
    family:"meaning", scenarioId:"understanding", modes:["definition-to-word"], cardFilter:"review",
    listValue:"curated:" + id, newReviewRatio:5, sessionSize:10, focusFilter:{dateWindow:"all"},
  });
  expect(run).toMatchObject({sessionSize:10, modes:["definition-to-word"], cardFilter:"review", materialMode:"collection"});
  expect(trainingMaterialKey(run)).toBe("collection:curated:" + id);
  expect(trainingMaterialKey({...run, listValue:"user:" + id})).toBe("collection:user:" + id);
  expect(trainingMaterialKey({...run, sessionSize:5})).toBe(trainingMaterialKey(run));
});

test("narrowed, exercise-specific and mixed sources never use whole-collection or goal counts", () => {
  const changes: Partial<TrainingSetupDraft>[] = [
    {materialMode:"selected-dictionaries", dictionaryIds:["one","two"]},
    {librarySelection:{category:"headwords", query:"water"}},
    {librarySelection:{category:"examples", query:"", labelId:id}},
    {dateWindow:"today"}, {sourceValue:"source:film"}, {partOfSpeech:["zn"]},
    {nounArticles:["de"]}, {family:"idiom"}, {family:"word-in-context"},
    {vocabulary:{mode:"frequency", profile:"spoken", from:1, to:10, meanings:1, materialKinds:[]}},
  ];
  for (const change of changes) {
    expect(trainingMaterialKey({...draft,...change})).toBeUndefined();
  }
  const hook = renderHook(() => useCoverage({...draft,...changes[0]}));
  expect(hook.result.current.status).toBe("unavailable");
  expect(request).not.toHaveBeenCalled();
});

test("failed or mismatched topic reads can be retried without manufacturing a zero", async () => {
  request.mockResolvedValueOnce(Response.json({id:"unrelated", started:0, total:480}))
    .mockResolvedValueOnce(Response.json({id, started:5, total:18}));
  const {result} = renderHook(() => useCoverage(draft));
  expect(result.current.status).toBe("loading");
  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(request).toHaveBeenCalledWith("/api/training/word-progress?language=nl&view=coverage&topic="+id,"learner",expect.anything());
  act(() => { if (result.current.status === "error") result.current.retry(); });
  await waitFor(() => expect(result.current).toEqual({status:"ready", started:5, total:18}));
  expect(request).toHaveBeenCalledTimes(2);
});

test("a single dictionary uses its own totals without borrowing the all-dictionaries row", async () => {
  request.mockResolvedValueOnce(Response.json({languageCode:"nl", materials:[
    {kind:"all", started:500, total:1000, due:5},
    {kind:"dictionary", id, name:"Example", personal:false, started:3,total:7,due:2},
  ]}));
  const hook = renderHook((selected:string) => useCoverage({...draft, materialMode:"selected-dictionaries", dictionaryIds:[selected]}), {initialProps:id});
  await waitFor(() => expect(hook.result.current).toEqual({status:"ready", started:3, total:7}));
  hook.rerender("other");
  expect(hook.result.current.status).toBe("unavailable");
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/training/material-progress?language=nl","learner",expect.anything());
});

test.each([2,0,null])("context completion reads the finished recipe and unique starts (%s)", async newMeanings => {
  const personal: TrainingSetupDraft = {...draft, family:"word-in-context", modes:["definition-to-word"], listValue:"user:"+id};
  request.mockImplementation(async path => {
    if (path === "/api/training/word-progress?session=finished") return Response.json({sessionId:"finished", newMeanings});
    if (path === "/api/training/availability") return Response.json({
      totalMeanings:19, totalWords:19, totalCards:19, newCards:7, totalReviews:0, dueToday:0,
      studyDay:"2026-12-22", timezone:"Europe/Amsterdam", asOf:"2026-12-22T13:00:00Z",
    });
    throw new Error("Unexpected request");
  });
  render(<TrainingSourceResult owner="learner" language="nl" sessionId="finished" name="Translation" draft={personal} />);
  expect(await screen.findByText("Started 12 of 19")).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledWith("/api/training/availability","learner",expect.objectContaining({
    body:JSON.stringify({languageCode:"nl",draft:personal}),
  }));
  expect(request).toHaveBeenCalledWith("/api/training/word-progress?session=finished","learner",expect.objectContaining({method:"GET"}));
  if (newMeanings) expect(await screen.findByText("+2 new")).toBeVisible();
  else expect(screen.queryByText(/\+\d+ new/)).toBeNull();
});
