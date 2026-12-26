export type FrequencyProfile="spoken"|"written";
export type VocabularyMaterialKind="word"|"other";
export type MeaningLimit=1|2|3|4|5|"all";
export type VocabularySelection={mode:"all"|"frequency";materialKinds:VocabularyMaterialKind[];profile:FrequencyProfile;from:number;to:number;meanings:MeaningLimit};
/** IDs name Library articles, not individual meanings. With all=true these are exclusions. */
export type LibraryArticleSelection = {all:boolean; groups:string[]};
export type CollectionProgressFilter = { progress?: "all" | "known" | "remaining"; contains?: string };
export function parseCollectionProgressFilter(value: Record<string, unknown>): CollectionProgressFilter | null {
 const { progress, contains } = value;
 if (progress === undefined && contains === undefined) return {};
 if (progress !== "all" && progress !== "known" && progress !== "remaining") return null;
 if (contains === undefined) return { progress };
 if (typeof contains !== "string" || contains.length > 200 || !contains.trim() || contains.includes("\0")) return null;
 return { progress, contains: contains.trim() };
}
export type LibraryTrainingSelection=CollectionProgressFilter & {articles?:LibraryArticleSelection;query:string;category:"headwords"|"examples"|"definitions"|"alphabetical";labelId?:string;labelName?:string;languageCode?:string};
const object=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
export function validFrequencyRange(from:number,to:number){return Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&from>=1&&to>=from;}
export function parseVocabularySelection(value:unknown):VocabularySelection|null{
 if(!object(value)||Object.keys(value).length!==6||Object.keys(value).some(key=>!["mode","materialKinds","profile","from","to","meanings"].includes(key))||
  typeof value.mode!=="string"||!["all","frequency"].includes(value.mode)||typeof value.profile!=="string"||!["spoken","written"].includes(value.profile)||
  typeof value.from!=="number"||typeof value.to!=="number"||!validFrequencyRange(value.from,value.to)||
  ![1,2,3,4,5,"all"].includes(value.meanings as MeaningLimit)||!Array.isArray(value.materialKinds)||value.materialKinds.length>1||
  value.materialKinds.some(kind=>kind!=="word"&&kind!=="other"))return null;
 return {mode:value.mode as VocabularySelection["mode"],materialKinds:[...value.materialKinds],profile:value.profile as FrequencyProfile,from:value.from,to:value.to,meanings:value.meanings as MeaningLimit};
}
function validArticles(value:unknown):value is LibraryArticleSelection {
 if (!object(value) || Object.keys(value).length !== 2 || typeof value.all !== "boolean" ||
     !Array.isArray(value.groups) || value.groups.length < 1 || value.groups.length > 200) return false;
 return value.groups.every(id=>typeof id==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
   && new Set(value.groups).size === value.groups.length;
}

export function parseLibraryTrainingSelection(value:unknown):LibraryTrainingSelection|null{
 if(!object(value)||Object.keys(value).some(key=>!["query","category","labelId","labelName","languageCode","articles","progress","contains"].includes(key))||
  (value.articles!==undefined && (!validArticles(value.articles) || value.category!=="headwords" || !value.languageCode))||
  typeof value.query!=="string"||value.query.length>200||typeof value.category!=="string"||!["headwords","examples","definitions","alphabetical"].includes(value.category)||
  (value.languageCode!==undefined&&(typeof value.languageCode!=="string"||value.languageCode.length>35||!/^([a-z]{2,3})(-[a-z0-9]{2,8})*$/.test(value.languageCode)))||
  (value.labelId!==undefined&&(typeof value.labelId!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(value.labelId)))||
  (value.labelName!==undefined&&(typeof value.labelName!=="string"||value.labelName.length>200)))return null;
 const projection = parseCollectionProgressFilter(value);
 if (!projection || (projection.progress && (value.labelId || !value.languageCode))) return null;
 return {...projection,...(value.articles?{articles:{all:value.articles.all,groups:[...value.articles.groups].sort()}}:{}),...(value.languageCode?{languageCode:value.languageCode as string}:{}),query:value.query.trim(),category:value.category as LibraryTrainingSelection["category"],...(value.labelId?{labelId:value.labelId as string}:{}),...(value.labelName?{labelName:value.labelName as string}:{})};
}
export const DEFAULT_VOCABULARY_SELECTION:VocabularySelection={mode:"all",materialKinds:[],profile:"spoken",from:1,to:100,meanings:"all"};
export const vocabularySelectionActive=(value?:VocabularySelection)=>Boolean(value&&(value.mode==="frequency"||value.meanings!=="all"||value.materialKinds.length));

/** Display names never affect selection or run identity. */
export function libraryTrainingCriteria(value?:LibraryTrainingSelection){return value?{...(value.progress?{progress:value.progress}:{}),...(value.contains?{contains:value.contains}:{}),...(value.articles?{articles:{all:value.articles.all,groups:[...value.articles.groups].sort()}}:{}),query:value.query,category:value.category,...(value.languageCode?{languageCode:value.languageCode}:{}),...(value.labelId?{labelId:value.labelId}:{})}:undefined;}
