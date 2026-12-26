import React from "react";
import {afterEach,expect,test,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {AccountTrainingOverview} from "@/components/training/pilot/AccountTrainingOverview";
import {coverRequest} from "@/components/training/pilot/useTrainingCover";
import {emptyTrainingSetups} from "@/lib/training/setups/model";
import type {TrainingSetupDraft} from "@/lib/training/setups/types";
import * as account from "@/lib/preferences/accountRequest";

afterEach(()=>{cleanup(); vi.restoreAllMocks();});
const id = "11111111-2222-4333-8444-555555555555";
const draft:TrainingSetupDraft = {listValue:"user:"+id, scenarioId:"understanding", modes:["word-to-definition"],
  sourceValue:"all",dateWindow:"all",newReviewRatio:2,cardFilter:"both"};

test("cover requests retain filters, ignore session length and never broaden to other sources",()=>{
  const body = coverRequest(draft,"nl",[]);
  expect(JSON.parse(body!).material).toEqual({kind:"collection",collectionType:"user",id});
  expect(coverRequest({...draft,family:"word-in-context",sourceWordStatus:"learning"},"nl",[])).toEqual(body);
  expect(coverRequest({...draft,family:"sentence"},"nl",[])).toEqual(body);
  expect(coverRequest({...draft,sessionSize:15},"nl",[])).toEqual(body);
  const selected:TrainingSetupDraft = {...draft, materialMode:"selected-dictionaries",dictionaryIds:[id],partOfSpeech:["zn"],nounArticles:["het"]};
  expect(JSON.parse(coverRequest(selected,"nl",[id])!)).toMatchObject({dictionaryIds:[id], filters:{parts:["noun"],article:"het"}});
  expect(coverRequest(selected,"nl",[])).toBeUndefined();
  expect(coverRequest({...draft,listValue:"curated:"+id},"nl",[id])).toBeUndefined();
  expect(coverRequest({...draft,librarySelection:{category:"headwords",query:"restricted"}},"nl",[id])).toBeUndefined();
});

test("only the active personal hero loads a scene and drops it on owner switch or image error", async ()=>{
  const src = "/card-scenes/"+"a".repeat(64)+".webp";
  const request = vi.spyOn(account,"authenticatedAccountRequest").mockImplementation(async (path,owner) =>
    Response.json(path==="/api/training/cover" && owner==="one" ? {src} : {}));
  const training = {name:"Dealing words", id:"a",languageCode:"nl", draft:{...draft,family:"word-in-context" as const}};
  const snapshot = emptyTrainingSetups();
  snapshot.document = {...snapshot.document,mainTrainingId:"a",trainings:[training,{...training,id:"b",name:"Other"}]};
  const show = (owner:string) => <AccountTrainingOverview ownerId={owner} selectedTrainingId="a" sourcesSettled
    interfaceLanguage="en" languageCode="nl" languageOptions={[{value:"nl",label:"Dutch"}]}
    lists={[{value:draft.listValue,label:"Mine"}]} dictionaries={[]} scenarios={[{value:"understanding",label:"Words",modes:draft.modes}]}
    snapshot={snapshot} accountStatus="ready" initialDraft={draft} pending={false} ready continueDisabled={false}
    materialUnavailable="" partialMaterialNotice="" setupUnavailable="" translationUnavailable="" translationLanguage="en"
    onSelect={vi.fn()} onCreate={vi.fn()} onDefaultLaunch={vi.fn()} onContinue={vi.fn()} onRetry={vi.fn()}/>;
  const view = render(show("one"));
  const image = () => view.container.querySelector("img");
  expect(screen.getByText("DW")).toBeVisible();
  await waitFor(()=>expect(image()?.src).toEqual(new URL(src, location.origin).href));
  expect(screen.getByText("DW")).toBeVisible();
  expect(image()).not.toBeVisible();
  fireEvent.load(image()!);
  await waitFor(()=>expect(image()).toBeVisible());
  expect(screen.queryByText("DW")).toBeNull();
  expect(request.mock.calls.filter(([url])=>url==="/api/training/cover")).toHaveLength(1);
  view.rerender(show("two"));
  expect(image()).toBeNull();
  await screen.findByText("DW");
  view.rerender(show("one"));
  await waitFor(()=>expect(image()?.src).toEqual(new URL(src, location.origin).href));
  expect(screen.getByText("DW")).toBeVisible();
  fireEvent.error(image()!);
  expect(image()).toBeNull();
  expect(screen.getByText("DW")).toBeVisible();
});

test("a saved label training opens the exact source on the cover", () => {
  const id = "knm-training";
  const labelId = "11111111-2222-4333-8444-555555555556";
  const selection = {labelId, labelName:"KNM", query:"school", category:"definitions" as const};
  const trainingDraft:TrainingSetupDraft = {...draft, materialMode:"all-dictionaries", listValue:"",
    librarySelection:selection, partOfSpeech:["zn"], nounArticles:["het"]};
  const snapshot = emptyTrainingSetups();
  snapshot.document = {...snapshot.document,mainTrainingId:id,trainings:[{id,name:"KNM",languageCode:"nl",draft:trainingDraft}]};
  const onBrowseLabel = vi.fn();
  const view = (withDateFilter:boolean) => <AccountTrainingOverview selectedTrainingId={id}
    interfaceLanguage="en" languageCode="nl" languageOptions={[{value:"nl",label:"Dutch"}]}
    lists={[]} dictionaries={[]} scenarios={[{value:"understanding",label:"Words",modes:draft.modes}]}
    snapshot={withDateFilter ? {...snapshot, document:{...snapshot.document, trainings:snapshot.document.trainings.map(training =>
      ({...training,draft:{...training.draft,dateWindow:"today"}}))}} : snapshot}
    accountStatus="ready" initialDraft={trainingDraft} pending={false} ready continueDisabled={false}
    materialUnavailable="" partialMaterialNotice="" setupUnavailable="" translationUnavailable="" translationLanguage="en"
    availability={{trainingId:id,status:"ready",totalMeanings:264,dueToday:2,totalReviews:2,stillNew:1}}
    onBrowseLabel={onBrowseLabel} onSelect={vi.fn()} onCreate={vi.fn()} onDefaultLaunch={vi.fn()} onContinue={vi.fn()} onRetry={vi.fn()}/>;
  const {rerender}=render(view(false));
  fireEvent.click(screen.getByRole("button",{name:"264 meanings"}));
  expect(onBrowseLabel).toHaveBeenCalledWith({...selection,filters:{parts:["noun"],article:"het"}},"nl");
  rerender(view(true));
  expect(screen.queryByRole("button",{name:"264 meanings"})).toBeNull();
});

test.each(["owned", "received"] as const)("the %s source opens before coverage arrives, independently of a filtered session", async ownership => {
  const browse = vi.fn(), resume = vi.fn();
  let resolve!: (response:Response)=>void;
  const response = new Promise<Response>(done => {resolve=done;});
  const request = vi.spyOn(account, "authenticatedAccountRequest").mockImplementation(async path =>
    path.startsWith("/api/library/collection-words?") ? response : Response.json({}));
  const kind = ownership === "received" ? "received" : "user";
  const run: TrainingSetupDraft = {...draft, partOfSpeech:["zn"]};
  render(<AccountTrainingOverview ownerId="owner" interfaceLanguage="en" languageCode="nl"
    languageOptions={[{value:"nl", label:"Dutch"}]} lists={[{value:draft.listValue,label:"Dealing words",ownership}]}
    dictionaries={[]} scenarios={[{value:"understanding", label:"Words", modes:draft.modes}]}
    snapshot={emptyTrainingSetups()} accountStatus="ready" initialDraft={draft} sourcesSettled
    ownedSession={{id:"run",completed:5,total:20,draft:run}} ready pending={false} continueDisabled={false}
    materialUnavailable="" partialMaterialNotice="" setupUnavailable="" translationUnavailable="" translationLanguage="en"
    onBrowseCollection={browse} onCreate={vi.fn()} onDefaultLaunch={vi.fn()} onContinue={resume} onSelect={vi.fn()} onRetry={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button",{name:"View collection"}));
  expect(browse).toHaveBeenCalledExactlyOnceWith({id,name:"Dealing words",ownership},"nl");
  expect(request).toHaveBeenCalledWith("/api/library/collection-words?id="+id+"&kind="+kind+"&language=nl&view=summary","owner",expect.anything());
  expect(screen.getByText("15 cards left")).toBeVisible();
  resolve(Response.json({id,kind,language:"nl",started:12,known:6,total:18}));
  fireEvent.click(await screen.findByRole("button",{name:"Whole collection · 6 of 18 known"}));
  expect(browse).toHaveBeenCalledTimes(2);
  expect(resume).not.toHaveBeenCalled();
  expect(screen.getByText("15 cards left")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Continue training"}));
  expect(resume).toHaveBeenCalledOnce();
});
