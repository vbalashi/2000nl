import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { GameSession } from "@/app/games/session";
import en from "@/app/games/en.json";
import GameHost from "@/app/games/host";
import { freshProgress } from "@/app/games/progress";
import { solution } from "@/app/games/question";

vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: async () => ({}) }));
vi.mock("@/lib/training/listService", () => ({ fetchAvailableLists: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const form = {id:"form",key:"form-key",entryId:"source",dictionary:true as const,skill:"past_singular",
  word:"lopen",task:"",prompt:"___",cue:"Je te voet verplaatsen.",input:true,answers:["liep","liep weg"]};
const partner = {...form,id:"pair",key:"pair-key",skill:"synonym",partnerEntryId:"outside",
  partner:"wandelen",cue:"Je te voet verplaatsen. → Rustig te voet gaan. (w·······)",answers:["wandelen"]};
const scope = {all:false,total:100,groups:["chosen"],language:"nl" as const,query:"",category:"browse" as const,
  dictionaryIds:null,filters:{parts:[],article:null}};

test("selection without authored material offers dictionary forms and an optional outside partner",async()=>{
  const sent=vi.fn();
  const api=vi.fn(async (url:string, init:RequestInit)=>{
    if (url==="/games/content?lang=en") return Response.json({packs:{},items:{},bindings:{}});
    if (url==="/games/results") {
      if (init.method==="POST") sent(JSON.parse(String(init.body)));
      return Response.json(freshProgress());
    }
    if (url==="/games/words") return Response.json({total:100,articleCount:1,meaningCount:1,entryIds:[]});
    if (url==="/games/dictionary") {
      expect(JSON.parse(String(init.body))).toEqual(scope);
      return Response.json({entryIds:["source"],questions:[form,
        {...form,skill:"past_plural",id:"plural",key:"plural-key",answers:["liepen"]},partner]});
    }
    throw Error("Unexpected request");
  });
  vi.stubGlobal("fetch",api);
  const {total,...selection}=scope;
  render(<GameHost userId="learner" language="en" onClose={vi.fn()} onPlayingChange={vi.fn()}
    onOpenLibrary={vi.fn()} returnTo="library" source={{kind:"scope",total,selection}} />);
  const toggle=await screen.findByRole("checkbox",{name:/Synonyms only/});
  expect(screen.getByText("Simple past · singular")).toBeVisible();
  expect(screen.getByText("Simple past · plural")).toBeVisible();
  fireEvent.click(toggle);
  expect(screen.queryByText("Synonyms")).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByText("Synonyms"));
  fireEvent.click(screen.getByRole("button",{name:"Start · 1"}));
  expect(screen.getByRole("heading",{name:/close in meaning to lopen/})).toBeVisible();
  const input = screen.getByRole("textbox");
  fireEvent.change(input,{target:{value:"stappen"}});
  fireEvent.keyDown(input,{key:"Enter"});
  fireEvent.keyDown(input,{key:"Enter",repeat:true});
  fireEvent.keyDown(input,{key:"Enter"});
  expect(screen.getByText(/The dictionary gives a different word/)).toBeVisible();
  expect(input).toHaveFocus();
  expect(screen.getByRole("button",{name:"Check"})).toBeDisabled();
  expect(sent).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:"Wandelen"}});
  expect(screen.queryByText(/The dictionary gives a different word/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Check"}));
  await waitFor(()=>expect(sent).toHaveBeenCalledWith({attemptId:expect.any(String),questionId:"pair",result:"yes",answer:"Wandelen"}));
  fireEvent.keyDown(input,{key:"Enter",repeat:true});
  expect(sent).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button",{name:"See results"})).toBeEnabled();
});

test("feedback preserves the accepted spelling of an alternative answer",()=>{
  expect(solution(form,"LIEP WEG","","")).toBe("liep weg");
});

test("returning to Games restores only accessible questions with an unchanged ID and skill",async()=>{
  const entryId="77777777-7777-4777-8777-777777777777";
  const id="dict1_p_"+entryId+"_"+"0".repeat(32);
  const progress={...freshProgress(),turn:1,seen:{[id]:false},
    difficult:{[form.key]:{id,day:"2026-01-01",at:1,status:"miss"}}};
  vi.stubGlobal("fetch",vi.fn(async (url:string,init:RequestInit)=>{
    if (url==="/games/content?lang=en") return Response.json({packs:{},items:{},bindings:{}});
    if (url==="/games/results") return Response.json(progress);
    if (url==="/games/words?scope=all") return Response.json([]);
    if (url==="/games/dictionary") {
      expect(JSON.parse(String(init.body))).toEqual({entryIds:[entryId]});
      return Response.json({entryIds:[entryId],questions:[{...form,id,entryId},partner]});
    }
    throw Error("Unexpected request");
  }));
  render(<GameHost userId="learner" language="en" onClose={vi.fn()} onPlayingChange={vi.fn()} onOpenLibrary={vi.fn()} />);
  fireEvent.click(await screen.findByText("Mistakes and hints"));
  expect(await screen.findByText(form.cue)).toBeVisible();
  expect(screen.queryByText(partner.cue)).toBeNull();
});

test("an explicit reveal finalizes just one miss and never submits a discarded synonym guess",async()=>{
  const send=vi.fn();
  render(<GameSession language="en" text={en} onAnswer={send} onClose={vi.fn()} onRetry={vi.fn()}
    round={{questions:[partner],title:"Synonyms",alternate:false,retry:false}} />);
  const input=screen.getByRole("textbox");
  fireEvent.change(input,{target:{value:"stappen"}});
  fireEvent.click(screen.getByRole("button",{name:"Check"}));
  expect(send).not.toHaveBeenCalled();
  const reveal=screen.getByRole("button",{name:"Show answer"});
  fireEvent.click(reveal);
  fireEvent.click(reveal);
  fireEvent.keyDown(input,{key:"Enter",repeat:true});
  expect(send).toHaveBeenCalledExactlyOnceWith(partner,"miss","");
  expect(screen.queryByText(/The dictionary gives a different word/)).toBeNull();
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("wandelen");
  expect(screen.queryByRole("textbox")).toBeNull();
});

test.each([form,{...partner,dictionary:undefined}])("ordinary forms and editorial synonyms keep first-attempt grading",item=>{
  const send=vi.fn();
  render(<GameSession language="en" text={en} onAnswer={send} onClose={vi.fn()} onRetry={vi.fn()}
    round={{questions:[item],title:"Practice",alternate:false,retry:false}} />);
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"other"}});
  fireEvent.click(screen.getByRole("button",{name:"Check"}));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1]).toBe("miss");
});
