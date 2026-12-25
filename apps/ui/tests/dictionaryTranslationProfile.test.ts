import crypto from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { dictionaryTranslationProfile } from "@/lib/translation/dictionaryTranslationProfile";
import { loadTranslationConfigFromEnv, createTranslator } from "@/lib/translation/translationProvider";
import { getOpenAiDictionaryMeaningPromptFingerprint, getOpenAiTranslationPromptFingerprint } from "@/lib/translation/prompts/promptFingerprint";
import { loadPromptText } from "@/lib/translation/prompts/promptLoader";
import { buildDictionaryMeaningTranslationMessages, buildDictionaryMeaningTranslationInventory, type DictionaryMeaningTranslationRequestV1 } from "@/lib/translation/dictionaryMeaningTranslationContract";
const request:DictionaryMeaningTranslationRequestV1={contractVersion:"dictionary-meaning-translation-v1",entryId:"synthetic",sourceContentFingerprint:"synthetic-v1",sourceLanguageCode:"nl",targetLanguageCode:"ru",headword:{text:"test",article:null,partOfSpeech:null,partOfSpeechCode:null},content:[{fieldId:"definition",role:"definition",text:"een proef"}]};
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});
beforeEach(()=>{vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_MODEL","gpt-6-luna");vi.stubEnv("AZURE_OPENAI_GPT41_MODEL","gpt-4.1");});
function azure(){vi.stubEnv("AZURE_OPENAI_ENDPOINT","https://legacy.openai.azure.com");vi.stubEnv("AZURE_OPENAI_API_KEY","legacy-secret");vi.stubEnv("AZURE_OPENAI_DEPLOYMENT","gpt-4.1");vi.stubEnv("AZURE_OPENAI_GPT41_MODEL","gpt-4.1");vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_MODEL","gpt-6-luna");vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_ENDPOINT","https://luna.openai.azure.com");vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_API_KEY_PRIMARY","luna-secret");vi.stubEnv("TRANSLATION_PROVIDER","openai");}
describe("one coherent dictionary translation profile",()=>{
 test("keeps the released Dutch instructions and selects multilingual resources for other sources", () => {
  for (const id of ["luna6", "gpt41", "legacy"]) {
   vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", id);
   const nlFingerprint = getOpenAiDictionaryMeaningPromptFingerprint();
   expect(getOpenAiDictionaryMeaningPromptFingerprint("nl-BE")).toBe(nlFingerprint);
   const selected = dictionaryTranslationProfile("de");
   expect(getOpenAiDictionaryMeaningPromptFingerprint("de")).not.toBe(nlFingerprint);
   for (const sourceLanguageCode of ["de", "en", "es", "fr-CA"]) {
    const [system, user] = buildDictionaryMeaningTranslationMessages({...request, sourceLanguageCode});
    expect(system.content).toBe(loadPromptText(selected.systemFile).trim());
    expect(JSON.parse(user.content)).toMatchObject({sourceLanguageCode, instructions: loadPromptText(selected.userFile).trim()});
   }
  }
 });
 test("keeps German source article and POS evidence without inferring a Dutch POS label", () => {
  const built = buildDictionaryMeaningTranslationInventory({
   entryId:"source", sourceContentFingerprint:"revision", sourceLanguageCode:"de", targetLanguageCode:"ru",
   word:{headword:"Probe", gender:"die", part_of_speech:"noun", raw:{meanings:[{definition:"Ein Test.", examples:["Die Probe beginnt."]}]}}
  });
  expect(built.headword).toMatchObject({article:"die", partOfSpeechCode:"noun", partOfSpeech:null});
  expect(built.content.map(field => field.fieldId)).toEqual(["definition", "example:0"]);
 });
 test("defaults dictionary to Luna without switching generic phrase translation",()=>{
  azure();vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","");
  expect(dictionaryTranslationProfile().model).toBe("gpt-6-luna");
  expect(loadTranslationConfigFromEnv({purpose:"dictionary"})).toMatchObject({models:{openai:"gpt-6-luna"},apiKeys:{openai:"luna-secret"},apiUrls:{openai:"https://luna.openai.azure.com/openai/v1/chat/completions"}});
  expect(loadTranslationConfigFromEnv().models?.openai).toBe("gpt-4.1");
 });
 test("rollback selects GPT4.1 model, prompt and a different cache identity together",()=>{
  azure();vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6");const luna=getOpenAiDictionaryMeaningPromptFingerprint();const fragment=getOpenAiTranslationPromptFingerprint();
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","gpt41");expect(loadTranslationConfigFromEnv({purpose:"dictionary"}).models?.openai).toBe("gpt-4.1");expect(dictionaryTranslationProfile().systemFile).toContain("gpt41_v4");expect(getOpenAiDictionaryMeaningPromptFingerprint()).not.toBe(luna);expect(getOpenAiTranslationPromptFingerprint()).toBe(fragment);
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","legacy");const expected=crypto.createHash("sha256").update([loadPromptText("openai_dictionary_meaning_system_v1.txt"),loadPromptText("openai_dictionary_meaning_user_v1.txt")].join("\n---\n")).digest("hex");expect(getOpenAiDictionaryMeaningPromptFingerprint()).toBe(expected);
 });
 test("prior Luna v5 retains exact primary prompt with current delivery settings",()=>{
  azure();vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6-v5");
  const p=dictionaryTranslationProfile();expect(p.systemFile).toContain("luna6_v5");
  const prompt=[loadPromptText(p.systemFile),loadPromptText(p.userFile)].join("\n---\n");
  expect(crypto.createHash("sha256").update(prompt).digest("hex")).toBe("869118b4b7d7e912a13e88e584d08f892e98b3a61b0833a2042f2e19a9e13fad");
  const previous=crypto.createHash("sha256").update(JSON.stringify({model:p.model,settings:p.requestSettings,prompt,explanationRepair:loadPromptText("openai_dictionary_explanation_repair_v1.txt")})).digest("hex");
  expect(getOpenAiDictionaryMeaningPromptFingerprint()).toBe(previous);
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6");expect(getOpenAiDictionaryMeaningPromptFingerprint()).not.toBe(previous);
 });
 test("context-aware default retains the exact prior v8/high rollback identity",()=>{
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6");const baseline=getOpenAiDictionaryMeaningPromptFingerprint();
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6-v11");expect(getOpenAiDictionaryMeaningPromptFingerprint()).toBe(baseline);
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6-v8-high");expect(getOpenAiDictionaryMeaningPromptFingerprint()).toBe("a351e2ae1e7591602aa00102d65163d58c82010a03ebfb2d9825e63a5e5785ba");expect(getOpenAiDictionaryMeaningPromptFingerprint()).not.toBe(baseline);
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6-v10");expect(getOpenAiDictionaryMeaningPromptFingerprint()).not.toBe(baseline);
 });
 test("unknown or incomplete profile fails closed instead of silently choosing another provider",()=>{
  azure();vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","arbitrary");expect(dictionaryTranslationProfile).toThrow("invalid_dictionary_translation_profile");
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6");vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_API_KEY_PRIMARY","");vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_API_KEY","");expect(()=>createTranslator(loadTranslationConfigFromEnv({purpose:"dictionary"}))).toThrow();
 });
 test("direct dictionary requests isolate credentials, model and cache even with Azure configured", async () => {
  azure();
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", "luna6");
  vi.stubEnv("OPENAI_API_URL", "https://generic.invalid/chat/completions");
  vi.stubEnv("OPENAI_API_KEY", "generic");
  vi.stubEnv("DEEPL_API_KEY", "unused");
  const original = getOpenAiDictionaryMeaningPromptFingerprint();
  const generic = loadTranslationConfigFromEnv();
  vi.stubEnv("DICTIONARY_TRANSLATION_BACKEND", "openai");
  vi.stubEnv("DICTIONARY_OPENAI_API_KEY", "direct-test");
  vi.stubEnv("DICTIONARY_OPENAI_MODEL", "gpt-6-luna");
  const direct = getOpenAiDictionaryMeaningPromptFingerprint();
  expect(direct).not.toBe(original);
  vi.stubEnv("DICTIONARY_OPENAI_MODEL", "synthetic-model");
  expect(getOpenAiDictionaryMeaningPromptFingerprint()).not.toBe(direct);
  expect(loadTranslationConfigFromEnv()).toEqual(generic);
  const config = loadTranslationConfigFromEnv({purpose:"dictionary"});
  expect(config.fallback).toBeUndefined();
  const mock = vi.fn(async (_url:unknown, _init?:RequestInit) => new Response(JSON.stringify({
    choices:[{finish_reason:"stop", message:{content:JSON.stringify({
      entryTranslation:{primaryText:"проверка", alternativeTexts:[], baseText:"проверка", note:null},
      contentTranslations:[{fieldId:"definition",text:"проверка"}],
    })}}],
  })));
  vi.stubGlobal("fetch", mock);
  await createTranslator(config).translator.translateDictionaryMeaning!(request);
  expect(mock).toHaveBeenCalledTimes(1);
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/chat/completions");
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer direct-test");
  expect(new Headers(init?.headers).has("api-key")).toBe(false);
  expect(JSON.parse(String(init?.body))).toMatchObject({model:"synthetic-model", reasoning_effort:"high"});
  vi.stubEnv("DICTIONARY_TRANSLATION_BACKEND", "azure");
  expect(getOpenAiDictionaryMeaningPromptFingerprint()).toBe(original);
 });
 test("incomplete or unknown direct settings cannot use other credentials", () => {
  azure();
  vi.stubEnv("OPENAI_API_KEY", "generic");
  vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", "luna6");
  const create = () => createTranslator(loadTranslationConfigFromEnv({purpose:"dictionary"}));
  vi.stubEnv("DICTIONARY_TRANSLATION_BACKEND", "unknown");
  expect(create).toThrow("invalid_dictionary_translation_backend");
  vi.stubEnv("DICTIONARY_TRANSLATION_BACKEND", "openai");
  vi.stubEnv("DICTIONARY_OPENAI_MODEL", "synthetic");
  vi.stubEnv("DICTIONARY_OPENAI_API_KEY", "");
  expect(create).toThrow();
  vi.stubEnv("DICTIONARY_OPENAI_MODEL", "");
  vi.stubEnv("DICTIONARY_OPENAI_API_KEY", "direct");
  expect(create).toThrow();
 });
 test("runtime prompt bytes and Luna request settings match the configured public test resources",async()=>{
  azure();vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE","luna6");
  const profile=dictionaryTranslationProfile();const system=loadPromptText(profile.systemFile),user=loadPromptText(profile.userFile);
  expect(crypto.createHash("sha256").update(system+"\n---\n"+user).digest("hex")).toBe("30f4f1765709dd26f30354b84c82253d8915286f43db20f3f824b53aaec1852a");
  const messages=buildDictionaryMeaningTranslationMessages(request);expect(messages[0].content).toBe(system.trim());expect(JSON.parse(messages[1].content).instructions).toBe(user.trim());
  const mock=vi.fn(async(_url: unknown, _init?: RequestInit)=>new Response(JSON.stringify({choices:[{finish_reason:"stop",message:{content:JSON.stringify({entryTranslation:{primaryText:"проверка",alternativeTexts:[],baseText:"проверка",note:null},contentTranslations:[{fieldId:"definition",text:"проверка"}]})}}],usage:{prompt_tokens:10,completion_tokens:20}}),{status:200}));vi.stubGlobal("fetch",mock);vi.spyOn(console,"info").mockImplementation(()=>{});
  const {translator}=createTranslator(loadTranslationConfigFromEnv({purpose:"dictionary"}));await translator.translateDictionaryMeaning!(request);const body=JSON.parse(mock.mock.calls[0][1]!.body as string);
  expect(mock.mock.calls[0][0]).toBe("https://luna.openai.azure.com/openai/v1/chat/completions");
  expect(new Headers(mock.mock.calls[0][1]?.headers).get("api-key")).toBe("luna-secret");
  expect(body).toMatchObject({model:"gpt-6-luna",reasoning_effort:"high",max_completion_tokens:32768,response_format:{type:"json_object"},messages});expect(body).not.toHaveProperty("temperature");expect(body).not.toHaveProperty("max_tokens");
 });
});
