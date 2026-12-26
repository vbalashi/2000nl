import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { accepts } from "@/app/games/model";
import { dictionaryOptions } from "@/app/games/dictionaryOptions";
import { dictionaryQuestions } from "@/app/games/dictionaryQuestions";
import { freshProgress } from "@/app/games/progress";

const { auth, rpc, service } = vi.hoisted(() => ({auth:vi.fn(), rpc:vi.fn(), service:vi.fn()}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: auth,
  getPlatformServiceSupabase: () => ({supabase: {rpc:service}}),
  jsonNoStore: (body: unknown, status = 200) =>
    Response.json(body, {status, headers: {"cache-control": "no-store"}}),
}));
import { POST as prepare } from "@/app/games/dictionary/route";
import { POST as answer } from "@/app/games/results/route";

const id = "77777777-7777-4777-8777-777777777777";
const partner = "99999999-9999-4999-8999-999999999999";
const group = "88888888-8888-4888-8888-888888888888";
const lexical = {reference_only:false, relations:[], variants:[]};
const variant = {condition:"main", label:"hoofdzin", forms:{past_singular:["liep"], past_plural:["liepen"]},
  excluded_exercises:[] as string[]};
const relation = {kind:"synonym", text:"wandelen", target_key:"destination"};
const source = {id, headword:"lopen", part_of_speech:"ww", language_code:"nl", dictionary_id:"d", management_kind:"source",
  raw:{_source:{source_entry_key:"origin"},meanings:[{definition:"Je te voet verplaatsen."}],
    lexical_v1:{...lexical,variants:[variant],relations:[relation]}}};
const target = {...source,id:partner,headword:"wandelen",raw:{_source:{source_entry_key:"destination"},
  meanings:[{definition:"Rustig te voet gaan."}], lexical_v1:lexical}};
const targets = new Map([[JSON.stringify([id,"destination"]),{targetEntryId:partner,targetHeadwordGroupId:group}]]);
const generate = (word=source, other=target) => dictionaryQuestions([word],targets,new Map([[partner,other]]));
const questions = generate();
const pair = questions.find(q=>q.skill==="synonym")!;
const request = (body:unknown) => new NextRequest("http://localhost/games/dictionary", {method:"POST",body:JSON.stringify(body)});
const response = (data:unknown) => ({abortSignal:async()=>({data})});
const submit = (body:object) => answer(request({attemptId:group,questionId:pair.id,result:"yes",answer:"wandelen",...body}));

beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv("WORD_GAMES_DIR","synthetic");
  auth.mockResolvedValue({supabase:{rpc},principal:{userId:"learner",authKind:"first_party"}});
  rpc.mockImplementation((name,args)=>{
    if (name==="word_games_scope_v1") return response({entryIds:args.p_candidates,articleCount:1,total:1,meaningCount:1});
    if (name==="word_games_library_v1") return response([{id:group,entryIds:[id]}]);
    if (name==="word_games_answer_v1") return response(freshProgress());
    throw Error("Unexpected RPC");
  });
  service.mockImplementation(name=>{
    if (name==="read_platform_v2_library_groups") return response({items:[source,target]});
    if (name==="resolve_platform_v2_lexical_targets") return response({targets:[
      {sourceEntryId:id,targetSourceEntryKey:"destination",entryId:partner,headwordGroupId:group},
    ]});
    throw Error("Unexpected reader");
  });
});
afterEach(()=>vi.unstubAllEnvs());

test("a typed prompt has one lexical identity, no invented options, and accepts all allowed surfaces",()=>{
  expect(questions.map(q=>q.skill)).toEqual(["past_singular","past_plural","synonym"]);
  expect(new Set(questions.map(q=>q.key)).size).toBe(3);
  expect(questions.every(q=>q.input && !q.options && !q.explain && /^g1-[0-9a-f]{32}$/.test(q.key))).toBe(true);
  expect(pair.cue).toContain("Rustig te voet gaan.");
  expect(pair.cue).not.toContain("wandelen");
  const v={...variant,forms:{past_singular:["liep weg","ging weg"],past_plural:["liepen weg"]},excluded_exercises:["past_plural"]};
  const result=generate({...source,raw:{...source.raw,lexical_v1:{...source.raw.lexical_v1,variants:[v]}}});
  expect(result.map(q=>q.skill)).toEqual(["past_singular","synonym"]);
  expect(accepts(result[0]," GING   weg ")).toBe(true);
  expect(accepts(result[0],"ging")).toBe(false);
  expect(result[0].id).not.toBe(questions[0].id);
});

test("omit ambiguous conditions, answer leaks, references, user copies and unverified pairs",()=>{
  const replace = (fields:Partial<typeof source.raw.lexical_v1>)=>generate({...source,
    raw:{...source.raw,lexical_v1:{...source.raw.lexical_v1,...fields}}});
  expect(replace({variants:[variant,{...variant,condition:"other"}]})).toEqual([pair]);
  expect(replace({reference_only:true})).toEqual([]);
  expect(generate({...source,management_kind:"user"})).toEqual([]);
  expect(replace({relations:[{...relation,target_key:"unverified"}]})).toHaveLength(2);
  expect(replace({relations:[relation,{...relation,kind:"antonym"}]})).toHaveLength(2);
  for (const other of [{...target,headword:"gaan"},{...target,part_of_speech:"zn"},{...target,dictionary_id:"other"},
    {...target,raw:{...target.raw,meanings:[{definition:"Wandelen in een park."}]}},
    {...target,raw:{...target.raw,lexical_v1:{...lexical,reference_only:true}}}]) {
    expect(generate(source,other)).toHaveLength(2);
  }
  expect(dictionaryQuestions([source],targets,new Map())).toHaveLength(2);
});

test("preserves the manual explanation, separates the two numbers and filters each outside partner",()=>{
  const item={...questions[0],id:"manual",dictionary:undefined,explain:"Original feedback",prompt:"Ik ___ naar huis."};
  const base={items:{manual:item},bindings:{manual:{entryId:id}},packs:{
    verbs:[{id:"verbs",title:"Verbs",description:"",items:["manual"]}]}};
  const data={questions,entryIds:[id]};
  const opened=dictionaryOptions(base,data,false);
  expect(opened.catalog.items.manual.explain).toBe("Original feedback");
  expect(opened.catalog.items[questions[0].id]).toBeUndefined();
  expect(opened.choices.find(x=>x.id==="past_singular")?.ids).toEqual(["manual"]);
  expect(opened.choices.find(x=>x.id==="past_plural")?.count).toBe(1);
  expect(opened.choices.find(x=>x.id==="synonyms")?.count).toBe(1);
  expect(dictionaryOptions(base,data,true).choices.some(x=>x.id==="synonyms")).toBe(false);
  expect(dictionaryOptions(base,{...data,entryIds:[id,partner]},true).choices.some(x=>x.id==="synonyms")).toBe(true);
});

test("Library selection uses only selected meanings, despite batch siblings. Partner is separately authorized",async()=>{
  const result=await prepare(request({all:false,total:1,groups:[group],language:"nl",category:"browse",query:"",
    dictionaryIds:null,filters:{parts:[],article:null}}));
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("no-store");
  const data=await result.json();
  expect(data.entryIds).toEqual([id]);
  expect(data.questions).toEqual(questions);
  expect(JSON.stringify(data)).not.toContain("destination");
  expect(rpc).toHaveBeenCalledWith("word_games_scope_v1",expect.objectContaining({p_candidates:[partner],p_all:true}));
  expect(service).toHaveBeenCalledWith("read_platform_v2_library_groups",{p_user_id:"learner",p_entry_ids:[id]});
});

test("rejects guest and connected clients and never accepts account overrides or unbounded input",async()=>{
  auth.mockResolvedValueOnce(new Response(null,{status:401})).mockResolvedValueOnce({principal:{authKind:"connected_client"}});
  expect((await prepare(request({entryIds:[id]}))).status).toBe(401);
  expect((await prepare(request({entryIds:[id]}))).status).toBe(403);
  for(const body of [{entryIds:[id],userId:"other"},{entryIds:[id,id]},{entryIds:Array(501).fill(id)},{entryIds:["bad"]}])
    expect((await prepare(request(body))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect(service).not.toHaveBeenCalled();
});

test("server reconstructs the exact question, checks current access and grade, then stores only the game result",async()=>{
  for(const change of [{answer:"lopen"},{answer:"stappen",result:"miss"},{answer:" ",result:"miss"},{result:"hint"},{answer:undefined},{questionId:pair.id.slice(0,-2)+"zz"},{key:"override"}])
    expect((await submit(change)).status).toBe(400);
  rpc.mockReturnValueOnce(response({entryIds:[id]})).mockReturnValueOnce(response({entryIds:[]}));
  expect((await submit({})).status).toBe(400);
  expect(rpc.mock.calls.filter(([name])=>name==="word_games_answer_v1")).toHaveLength(0);
  expect((await submit({answer:"Wandelen"})).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("word_games_answer_v1",{p_attempt_id:group,p_question_id:pair.id,p_skill_key:pair.key,p_result:"yes"});
  expect((await submit({answer:"",result:"miss"})).status).toBe(200);
});

test.each(["Rustig te voet gaan.", "Onzeker te voet gaan."])("conflicting linked answers with the same mask are excluded for %s",definition=>{
  const duplicate = "22222222-2222-4222-8222-222222222222";
  const ambiguity = new Map(targets);
  ambiguity.set(JSON.stringify([id,"second"]),{targetEntryId:duplicate,targetHeadwordGroupId:group});
  const other = {...target,id:duplicate,headword:"wankelen",raw:{...target.raw,meanings:[{definition}]}};
  const word = {...source,raw:{...source.raw,lexical_v1:{...source.raw.lexical_v1,
    relations:[relation,{...relation,text:other.headword,target_key:"second"}]}}};
  expect(dictionaryQuestions([word],ambiguity,new Map([[partner,target],[duplicate,other]]))
    .some(q=>q.skill==="synonym")).toBe(false);
});

test("checking a past form does not load any relation targets",async()=>{
  expect((await submit({questionId:questions[0].id,answer:"liep"})).status).toBe(200);
  expect(service).toHaveBeenCalledExactlyOnceWith("read_platform_v2_library_groups",
    {p_user_id:"learner",p_entry_ids:[id]});
});

test("number alone cannot determine a reflexive pronoun, but separable particles remain valid",()=>{
  for (const [label, singular, plural] of [
    ["hoofdzin", "hield me in", "hielden ons in"],
    ["hoofdzin", "hield zich in", "hielden zich in"],
    ["Met ‘zich’", "betaalde uit", "betaalden uit"],
    ["wederkerend", "betaalde uit", "betaalden uit"],
  ]) {
    const v = {...variant,label,forms:{past_singular:[singular],past_plural:[plural]}};
    const result = generate({...source, raw:{...source.raw,lexical_v1:{...source.raw.lexical_v1,variants:[v]}}});
    expect(result).toEqual([pair]);
  }
});
