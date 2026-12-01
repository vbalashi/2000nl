import { readAvailableDictionaryCatalog } from "@/lib/platform/availableDictionaryCatalog";
import { createMaterialPreferencesRepository } from "@/lib/training/material/repository";
import { assistantLabels, type AssistantDictionaryMatch, type AssistantReply } from "@/lib/platform/personalCardAssistantContract";
import type { AuthenticatedSupabase } from "@/lib/platform/serverSupabase";

export const dictionarySearchTool = {type:"function",function:{
  name:"search_dictionaries",
  description:"Find the dictionary itself by its catalog title or title fragment, or list dictionaries the learner can open. Do not use for looking up words or meanings inside dictionaries. Supply the actual title only in query; set listAll only for an explicit list request.",
  parameters:{type:"object",properties:{query:{type:"string"},listAll:{type:"boolean"}},additionalProperties:false},
}};

export function titleRequest(question: string): {query?:string;listAll?:boolean} | null {
  const request = question.trim().replace(/[.!?]+$/u,"").trim();
  if (/^(?:(?:покажи|перечисли|какие) (?:мне )?(?:все |мои )?(?:доступные )?словари(?: мне доступны| доступны)?|(?:show|list) (?:me )?(?:all |my |the )?(?:available )?dictionaries|(?:toon|welke) (?:alle |mijn |de )?(?:beschikbare )?woordenboeken(?: zijn beschikbaar)?|(?:покажи|перелічи) (?:мені )?(?:усі |всі |мої )?(?:доступні )?словники)$/iu.test(request)) return {listAll:true};
  // In English "dictionary" can also modify the object of a word lookup.
  if (/^(?:find|open|show) (?:me )?(?:a |the )?dictionary (?:entries|entry|definitions?|meanings?|translations?|examples?) (?:of|for|containing|with)\b/iu.test(request)) return null;
  const match = /^(?:(?:найди|открой|покажи) (?:мне )?словарь(?: по названию| с названием)?|(?:find|open|show) (?:me )?(?:a |the )?dictionary(?: (?:titled|named|called|by (?:its )?title))?|(?:знайди|відкрий|покажи) (?:мені )?словник(?: за назвою| з назвою)?|(?:zoek|open|toon) (?:het |een )?woordenboek(?: (?:met de titel|met de naam))?)(?:\s*:\s*|\s+|$)(.*)$/iu.exec(request);
  if (!match) return null;
  const query = match[1].trim().replace(/^[«“"](.+)[»”"]$/u,"$1").trim();
  if (query.length > 120 || /[\r\n]/u.test(query)) return null;
  return query ? {query} : {};
}

/** The same readable, enabled sources as the Library selector, resolved for this authenticated account. */
export async function selectableDictionaries(auth:AuthenticatedSupabase,language:string,signal:AbortSignal): Promise<AssistantDictionaryMatch[]> {
  const [catalog,preferences] = await Promise.all([
    readAvailableDictionaryCatalog(auth,language,signal),
    createMaterialPreferencesRepository(auth.supabase).load(auth.user.id),
  ]);
  if (!catalog.dictionaries) throw new Error("dictionary_catalog_unavailable");
  const {learningLanguages,disabledDictionaryIds} = preferences.document;
  if (learningLanguages.length && !learningLanguages.some(item=>item.code===language&&!item.paused)) return [];
  return catalog.dictionaries.filter(item=>item.languageCode===language && (item.kind==="user" || !disabledDictionaryIds.includes(item.id)))
    .map(({id,name,languageCode,entryCount})=>({id,name,languageCode,entryCount}));
}

const nameKey = (name:string) => name.normalize("NFKC").toLowerCase().replace(/[\s\p{Pd}]+/gu,"");
export async function searchDictionaries(auth:AuthenticatedSupabase, language:string, locale:string, args:Record<string,unknown>, signal:AbortSignal):Promise<AssistantReply | null> {
  const labels=assistantLabels(locale);
  if (Object.keys(args).some(key=>key!=="query"&&key!=="listAll") || (args.query!==undefined && (typeof args.query!=="string"||args.query.length>120)) ||
      (args.listAll!==undefined && typeof args.listAll!=="boolean")) return null;
  const key=nameKey(typeof args.query==="string"?args.query:"");
  const base={mode:"dictionarySearch" as const,searched:false,suggestions:[]};
  if (!key && args.listAll!==true) return {...base,dictionaries:[],needsClarification:true,message:labels.dictionaryAskTitle};
  const matches=(await selectableDictionaries(auth,language,signal)).filter(row=>!key||nameKey(row.name).includes(key));
  matches.sort((a,b)=>Number(nameKey(b.name)===key)-Number(nameKey(a.name)===key) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const limit=10;
  return {...base,dictionaries:matches.slice(0,limit),message:matches.length>limit?labels.dictionaryLimit:matches.length?labels.dictionaryMatches:labels.dictionaryEmpty};
}
