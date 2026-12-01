/** @vitest-environment node */
import {NextRequest} from "next/server";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {POST} from "@/app/api/library/card-assistant/route";
import {titleRequest} from "@/app/api/library/card-assistant/dictionarySearch";
import {GET} from "@/app/api/library/card-assistant/dictionary/route";

const {authenticate,catalog,settings,service}=vi.hoisted(()=>({authenticate:vi.fn(),catalog:vi.fn(),settings:vi.fn(),service:vi.fn()}));
vi.mock("@/lib/platform/serverSupabase",()=>({
  getAuthenticatedSupabase:authenticate,getPlatformServiceSupabase:service,jsonNoStore:(value:unknown,status=200)=>Response.json(value,{status}),
}));
vi.mock("@/lib/platform/assistantAccess",()=>({withAssistantAllowance:async(request:Request,_kind:string,run:(auth:unknown)=>Promise<Response>)=>{
  const auth=await authenticate(request);return auth instanceof Response?auth:run(auth);
}}));

const actor="68100000-0000-4000-8000-000000000001";
const ids=Array.from({length:14},(_,i)=>"68200000-0000-4000-8000-"+String(i).padStart(12,"0"));
const row=(index:number,name:string,kind="platform")=>({id:ids[index],name,language_code:"nl",kind,visibility:"general",entry_count:index+1});
const prefs={schemaVersion:1,learningLanguages:[{code:"nl",paused:false}],disabledDictionaryIds:[ids[2]]};
const post=(question:string,extra:Record<string,unknown>={})=>POST(new NextRequest("http://localhost/api/library/card-assistant",{method:"POST",
  body:JSON.stringify({surface:"global",intent:"global-request",word:"bank",definition:"meubel",languageCode:"nl",interfaceLanguage:"en",question,
    screenContext:{entryId:"seat",cardSide:"front",examples:[]},...extra})}));
const open=(id:string)=>GET(new NextRequest("http://localhost/api/library/card-assistant/dictionary?languageCode=nl&id="+id));
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv("OPENAI_API_KEY","synthetic");vi.stubEnv("AZURE_OPENAI_API_KEY","");
  vi.stubEnv("TRANSLATION_PROMPTS_JSON",JSON.stringify({"personal_card_search_v1.txt":"Return JSON."}));
  settings.mockResolvedValue({data:{material_preferences_revision:1,material_preferences:prefs},error:null});
  const read={select:()=>read,eq:()=>read,abortSignal:()=>read,maybeSingle:settings};
  authenticate.mockResolvedValue({user:{id:actor},principal:{userId:actor,authKind:"first_party"},supabase:{from:()=>read,rpc:(name:string,args:unknown)=>({abortSignal:()=>catalog(name,args)})}});
  catalog.mockResolvedValue({data:[row(0,"VanDale Dutch"),row(1,"Van Dale"),row(2,"Van Dale Disabled"),row(3,"Winter Glossary")]});
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

it.each(["Найди словарь по названию Van Dale","Open the dictionary titled Van-Dale","Знайди словник за назвою Van Dale","Zoek het woordenboek Van Dale"])("finds enabled dictionary titles, preserving separate identities: %s",async question=>{
  const provider=vi.fn();vi.stubGlobal("fetch",provider);
  const response=await post(question,{userId:"wrong",libraryScope:{dictionaryIds:[ids[3]]}});
  expect(response.status).toBe(200);
  const reply=await response.json();
  expect(reply).toMatchObject({mode:"dictionarySearch",searched:false,dictionaries:[
    {id:ids[1],name:"Van Dale",entryCount:2},{id:ids[0],name:"VanDale Dutch",entryCount:1},
  ]});
  expect(catalog).toHaveBeenCalledWith("get_available_dictionary_sources",{p_user_id:actor,p_language_code:"nl"});
  expect(provider).not.toHaveBeenCalled();expect(service).not.toHaveBeenCalled();
});

it("asks for the missing title and lists up to ten only on an explicit list request",async()=>{
  expect(await (await post("Найди словарь по названию")).json()).toMatchObject({needsClarification:true,dictionaries:[]});
  expect(catalog).not.toHaveBeenCalled();
  catalog.mockResolvedValue({data:ids.map((_,i)=>row(i,"Title "+i))});
  const reply=await (await post("List available dictionaries")).json();
  expect(reply.dictionaries).toHaveLength(10);
  expect(reply.message).toMatch(/10/);
});

it("does not disclose absent or disabled sources and refuses stale selections",async()=>{
  for (const [title,id] of [["Private unseen",ids[7]],["Van Dale Disabled",ids[2]]]) {
    expect(await (await post("Find dictionary "+title)).json()).toMatchObject({mode:"dictionarySearch",dictionaries:[]});
    expect((await open(id)).status).toBe(404);
  }
  expect(await (await open(ids[1])).json()).toEqual({id:ids[1],languageCode:"nl"});
  catalog.mockResolvedValue({data:[]});
  expect((await open(ids[1])).status).toBe(404);
  expect(service).not.toHaveBeenCalled();
});

it("limits results to the active learning language and distinguishes catalog failure from zero results",async()=>{
  settings.mockResolvedValue({data:{material_preferences_revision:2,material_preferences:{...prefs,learningLanguages:[{code:"en",paused:false},{code:"nl",paused:true}]}}});
  expect(await (await post("Найди словарь Van Dale")).json()).toMatchObject({dictionaries:[]});
  expect((await open(ids[0])).status).toBe(404);
  catalog.mockResolvedValue({error:{code:"unavailable"}});
  expect((await post("Найди словарь Van Dale")).status).toBe(503);
  expect((await open(ids[0])).status).toBe(503);
});

it("grounds a freely phrased title request in the caller's catalog after delegating from an open card",async()=>{
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({action:"delegate",message:"",example:null,noteText:null})}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:"catalog",function:{name:"search_dictionaries",arguments:'{"query":"Winter"}'}}]}}]}));
  vi.stubGlobal("fetch",provider);
  const reply=await (await post("Is there a dictionary around called Winter?")).json();
  expect(reply).toMatchObject({mode:"dictionarySearch",dictionaries:[{id:ids[3],name:"Winter Glossary"}]});
  expect(service).not.toHaveBeenCalled();
});

it("fails closed on account denial and invalid selection IDs",async()=>{
  expect((await open("garbage")).status).toBe(400);
  authenticate.mockResolvedValue(Response.json({error:"unauthorized"},{status:401}));
  expect((await post("Open the dictionary Van Dale")).status).toBe(401);
  expect((await open(ids[0])).status).toBe(401);
  expect(catalog).not.toHaveBeenCalled();
});

it("keeps lexical noun phrases on the word-lookup route and accepts explicitly named titles",()=>{
  expect(titleRequest("Find dictionary entries for bank")).toBeNull();
  expect(titleRequest("Show me the dictionary definition of bank")).toBeNull();
  expect(titleRequest("Open the dictionary titled Definitions for Beginners")).toEqual({query:"Definitions for Beginners"});
});

it.each([
  ["Покажи доступные словари.", "Выберите словарь, чтобы открыть его в библиотеке."],
  ["Покажи словники.", "Виберіть словник, щоб відкрити його в бібліотеці."],
])("answers the dictionary list in the request language on an English interface: %s", async (question,message)=>{
  const reply=await (await post(question)).json();
  expect(reply).toMatchObject({mode:"dictionarySearch",message});
  expect(reply.dictionaries.length).toBeGreaterThan(0);
});
