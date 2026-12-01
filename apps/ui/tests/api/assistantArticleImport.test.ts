/** @vitest-environment node */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { articleSourceUrl } from "@/app/api/library/card-assistant/articleImportRequest";
import { explicitPassage } from "@/app/api/library/card-assistant/passageImport";
import { POST } from "@/app/api/library/card-assistant/route";

const {fetchHtml, extract, allowance, service} = vi.hoisted(()=>({
  fetchHtml:vi.fn(), extract:vi.fn(), allowance:vi.fn(), service:vi.fn(),
}));
vi.mock("@/app/api/library/card-assistant/fetchArticleHtml",()=>({fetchArticleHtml:fetchHtml}));
vi.mock("@/app/api/library/card-assistant/extractArticleText",()=>({extractArticle:(html:string)=>({text:extract(html),title:"Test article"})}));
vi.mock("@/lib/platform/assistantAccess",()=>({withAssistantAllowance:allowance}));
vi.mock("@/lib/platform/serverSupabase",()=>({
  getPlatformServiceSupabase:service, jsonNoStore:(value:unknown,status=200)=>Response.json(value,{status}),
}));

const url = "https://example.org/nieuws/teacher?lesson=3#ochtend";
const articleText = "De bakker verkoopt brood. De winkel opent vroeg.";
const candidates = [{word:"brood",definition:"Eten van meel."},{word:"teacher",definition:"In de URL."},
  {word:"winkel",definition:"Een plaats waar je iets koopt."},{word:"brood",definition:"Dubbel."}];
const providerReply = (content:unknown) => Response.json({choices:[{message:{content:JSON.stringify(content)}}]});
const post = (question:string,extra:Record<string,unknown>={},signal?:AbortSignal) => POST(new NextRequest("http://localhost/api/library/card-assistant",{
  method:"POST",signal,body:JSON.stringify({surface:"global",intent:"global-request",word:"bank",definition:"een zitmeubel",languageCode:"nl",
    interfaceLanguage:"en",question,screenContext:{entryId:"seat",cardSide:"front",examples:[]},...extra}),
}));

beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv("OPENAI_API_KEY","synthetic");
  vi.stubEnv("AZURE_OPENAI_API_KEY","");
  vi.stubEnv("TRANSLATION_PROMPTS_JSON",JSON.stringify({"personal_card_search_v1.txt":"Return JSON."}));
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","synthetic-local-feedback-signing-key");
  allowance.mockImplementation((_request,_kind,work)=>work({principal:{userId:"qa-owner"},user:{id:"qa-owner"},supabase:{rpc:vi.fn()}}));
  fetchHtml.mockResolvedValue("<article>Read me</article>");
  extract.mockReturnValue(articleText);
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

it.each([
  url, "Выбери слова из "+url, "Извлеки слова из статьи по ссылке: "+url, "Подбери слова для моих карточек из этой статьи: "+url,
  "Pick words for my cards from "+url, "Вибери слова з цієї статті: "+url, "Haal woorden uit dit artikel: "+url,
])("grounds an explicit single link import solely in its extracted body (%s)",async question=>{
  const provider=vi.fn().mockResolvedValue(providerReply({delegate:false,candidates}));
  vi.stubGlobal("fetch",provider);
  const response=await post(question);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({searched:false,feedback:{journey:"search"},importSource:{kind:"web",title:"Test article"},passageDrafts:[
    {word:"brood",definition:"Eten van meel.",example:"De bakker verkoopt brood."},
    {word:"winkel",definition:"Een plaats waar je iets koopt.",example:"De winkel opent vroeg."},
  ]});
  expect(fetchHtml).toHaveBeenCalledTimes(1);expect(fetchHtml).toHaveBeenCalledWith(url,expect.any(AbortSignal));
  expect(extract).toHaveBeenCalledTimes(1);expect(extract).toHaveBeenCalledWith("<article>Read me</article>");
  expect(provider).toHaveBeenCalledTimes(1);
  const modelBody=JSON.parse(provider.mock.calls[0][1].body);
  expect(modelBody.messages).toHaveLength(2);
  expect(JSON.parse(modelBody.messages[1].content)).toEqual({passage:articleText});
  expect(modelBody.tools).toBeUndefined();
  expect(service).not.toHaveBeenCalled();
});

it.each(["fetch","unreadable","empty","ungrounded"])("returns a localized recovery when the article is %s",async scenario=>{
  if (scenario==="fetch") fetchHtml.mockRejectedValue(new Error("network details must stay private"));
  if (scenario==="unreadable") extract.mockImplementation(()=>{throw Error("broken HTML");});
  if (scenario==="empty") extract.mockReturnValue(" ");
  const provider=vi.fn().mockResolvedValue(providerReply({delegate:false,candidates:[{word:"teacher",definition:"From the URL."}]}));
  vi.stubGlobal("fetch",provider);
  const response=await post(url,{interfaceLanguage:"ru"});
  const reply=await response.json();
  expect(response.status).toBe(200);
  expect(reply).toMatchObject({outOfScope:true,searched:false,feedback:{journey:"search"},message:expect.stringMatching(/встав|текст/iu)});
  expect(reply.passageDrafts).toBeUndefined();
  expect(provider).toHaveBeenCalledTimes(scenario==="ungrounded"?1:0);
  expect(service).not.toHaveBeenCalled();
});

it("does not fetch an article or contact the model until authentication and allowance pass",async()=>{
  allowance.mockResolvedValueOnce(Response.json({error:"assistant_allowance_exhausted"},{status:403}));
  const provider=vi.fn();vi.stubGlobal("fetch",provider);
  expect((await post(url)).status).toBe(403);
  expect(fetchHtml).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it("aborts the article reader with the original request",async()=>{
  const controller=new AbortController();
  fetchHtml.mockImplementation((_url,signal:AbortSignal)=>{
    controller.abort();
    signal.throwIfAborted();
  });
  const provider=vi.fn();vi.stubGlobal("fetch",provider);
  expect((await post(url,{},controller.signal)).status).toBe(499);
  expect(fetchHtml).toHaveBeenCalledTimes(1);
  expect(extract).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it.each(["I want to report a problem: "+url,"What does the word teacher mean in "+url+"?",
  "Do not import words from this article: "+url])("treats a URL in another request as text (%s)",async question=>{
  const provider=vi.fn().mockResolvedValue(providerReply({action:"explain",message:"Explanation.",example:null,noteText:null}));
  vi.stubGlobal("fetch",provider);
  const reply=await (await post(question)).json();
  expect(reply.passageDrafts).toBeUndefined();
  expect(fetchHtml).not.toHaveBeenCalled();
});

it("does not fetch multiple articles or fall back to a lookup with no model configured",async()=>{
  await post(url+" https://example.org/second");
  vi.stubEnv("OPENAI_API_KEY","");
  expect((await post(url)).status).toBe(503);
  expect(fetchHtml).not.toHaveBeenCalled();
  expect(service).not.toHaveBeenCalled();
});


it("imports a lone www address via HTTPS and leaves a domain mentioned in a question untouched",async()=>{
  const domain="www.example.org/fiets?q=1#lesson";
  const provider=vi.fn().mockResolvedValueOnce(providerReply({delegate:false,candidates}))
    .mockResolvedValueOnce(providerReply({action:"explain",message:"Explanation.",example:null,noteText:null}));
  vi.stubGlobal("fetch",provider);
  expect((await (await post(domain)).json()).passageDrafts).toHaveLength(2);
  expect(fetchHtml).toHaveBeenCalledWith("https://"+domain,expect.any(AbortSignal));
  await post("Why does "+domain+" appear on this card?");
  expect(fetchHtml).toHaveBeenCalledTimes(1);
});

it("does not interpret the colon in a URL scheme as the start of a pasted passage",()=>{
  expect(explicitPassage("Find words in this text with an illustration from https://example.org/kaart")).toBeNull();
});


it("retains a web source address without credentials, tracking parameters or fragments",async()=>{
  const provider=vi.fn().mockResolvedValue(providerReply({delegate:false,candidates}));
  vi.stubGlobal("fetch",provider);
  const response=await post("https://example.org/article?utm_source=local#section");
  expect((await response.json()).importSource).toEqual({kind:"web",title:"Test article",url:"https://example.org/article"});
  expect(articleSourceUrl(url)).toBeUndefined();
  expect(articleSourceUrl("https://user:password@example.org/article")).toBeUndefined();
});
