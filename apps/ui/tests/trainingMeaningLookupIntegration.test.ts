import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {afterEach,expect,test,vi} from "vitest";
import {performPlatformV2Lookup} from "@/lib/platform/platformV2LookupService";
import {fetchPlatformV2TrainingEntry,prefetchPlatformV2TrainingEntry,consumePrefetchedPlatformV2TrainingEntry,clearPlatformV2TrainingClientCaches} from "@/lib/platform/platformV2TrainingClient";
import {buildTrainingSenseCardModel} from "@/components/training/v2/trainingSenseCardModel";
vi.mock("@/lib/platform/platformV2Http",()=>({platformV2AuthenticatedJsonHeaders:async()=>({authorization:"Bearer test"})}));
let resourceDir: string | undefined;
afterEach(async () => {
  clearPlatformV2TrainingClientCaches();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  if (resourceDir) await rm(resourceDir, { recursive: true, force: true });
  resourceDir = undefined;
});
const sceneSrc = "/card-scenes/" + "a".repeat(64) + ".webp";

async function publishScenes(contents: string) {
  const manifestPath = join(resourceDir!, "manifest.json");
  const pendingPath = join(resourceDir!, "pending.json");
  await writeFile(pendingPath, contents);
  await rename(pendingPath, manifestPath);
}

function acceptedScenes() {
  return JSON.stringify({
    dictionarySlug: "demo",
    bindings: { "demo-1": { status: "accept", provider: "owned", src: sceneSrc } },
  });
}
const entry=(ordinal:number,kind:string,languageCode:string)=>{
 const id=`75400000-0000-4000-8000-${String(ordinal).padStart(12,"0")}`;
 return {id,dictionary_id:"dictionary",language_code:languageCode,headword:"bank",meaning_id:ordinal,meanings_count:99,
  raw:{meanings:[{definition:`Visible definition ${ordinal}`}]},
  dictionary:{id:"dictionary",language_code:languageCode,slug:"demo",name:"Demo",kind,visibility:"system",schema_key:"nl-example-v2",schema_version:1},
  platform_v2_identity:{entryId:id,headwordGroupId:"article",meaningOrdinal:ordinal,reportContentRevision:null,
   contentNodeBindings:[{contentNodeId:`definition-${ordinal}`,sourcePath:"raw.meanings[0].definition",kind:"definition",parentContentNodeId:null,sourceTextFingerprint:`fingerprint-${ordinal}`} ]}};
};
test.each((["first-fetch","prefetch"] as const).flatMap(path=>[
 {path,languageCode:"nl",kind:"user",ordinals:[1,3],expected:undefined},
 {path,languageCode:"nl",kind:"user",ordinals:[1,2],expected:undefined},
 ...["nl","de","en","fr","es"].map(languageCode=>({path,languageCode,kind:"curated",ordinals:[1,2,3],expected:{ordinal:1,total:3}})),
]))("lookup → $path without permit → card model: $kind / $languageCode / $ordinals",async({path,languageCode,kind,ordinals,expected})=>{
 const items=ordinals.map(n=>entry(n,kind,languageCode));
 const illustrated = languageCode === "nl" && kind === "curated";
 if (illustrated) {
   resourceDir = await mkdtemp(join(tmpdir(), "training-scenes-"));
   vi.stubEnv("TRAINING_SCENES_MANIFEST", join(resourceDir, "manifest.json"));
   if (path === "first-fetch") await publishScenes(acceptedScenes());
   items.forEach((item, index) => Object.assign(item.raw, {_source:{source_entry_key:"demo-" + (index + 1)}}));
 }
 const rpc=vi.fn(async(name:string)=> name==="read_platform_v2_training_group"
  ? {data:{items,page:{selectedTierComplete:true,nextGroupCursor:null}},error:null}
  : {data:[],error:null});
 const query:any={select:()=>query,eq:()=>query,in:()=>query,then:(resolve:any)=>Promise.resolve({data:[],error:null}).then(resolve)};
 const supabase={rpc,from:()=>query};
 vi.stubGlobal("fetch",vi.fn(async(_url,init)=>{
  const request=JSON.parse(init.body);
  const response=await performPlatformV2Lookup({kind:"authenticated",auth:{user:{id:"viewer"},principal:{authKind:"first_party",scopes:new Set(["platform:write"])},supabase} as any,service:{supabase} as any},request);
  return Response.json(response.payload,{status:response.status});
 }));
 const input={entryId:items[0].id,cardTypeId:"word-to-definition",contentLanguageCode:languageCode,translationTargetLanguageCode:null,cacheOwnerId:`${path}:${kind}:${ordinals.join()}`};
 const fetched=path==="prefetch" ? await prefetchPlatformV2TrainingEntry(input) : await fetchPlatformV2TrainingEntry(input);
 const selected=path==="prefetch" ? await consumePrefetchedPlatformV2TrainingEntry(input) : fetched;
 expect(selected?.state).toBe("ready");
 if(selected?.state!=="ready")throw new Error("lookup must remain renderable");
 expect(selected.group.entryCount).toBe(items.length);
 expect(selected.entry.meaningCount).toBe(expected?.total);
 const model=buildTrainingSenseCardModel({...selected,interfaceLanguage:"en"});
 expect(model.illustration?.src).toBe(illustrated && path === "first-fetch" ? sceneSrc : undefined);
 for (const sibling of selected.group.entries.slice(1)) {
   if (sibling.kind === "sense-card") {
     expect(buildTrainingSenseCardModel({group:selected.group,entry:sibling,interfaceLanguage:"en"}).illustration)
       .toBeUndefined();
   }
 }
 expect(model.audioCapability?.contentLanguageCode).toBe(languageCode);
 expect(model.entryId).toBe(items[0].id);
 expect(model.meaning).toEqual(expected);
 if (illustrated && path === "prefetch") {
   vi.useFakeTimers({ toFake: ["Date"] });
   await prefetchPlatformV2TrainingEntry(input);
   await publishScenes(acceptedScenes());
   const stillPrefetched = await prefetchPlatformV2TrainingEntry(input);
   expect(stillPrefetched.state === "ready" && stillPrefetched.entry.illustration).toBeUndefined();
   vi.setSystemTime(Date.now() + 31_000);
   await prefetchPlatformV2TrainingEntry(input);
   const refreshed = await consumePrefetchedPlatformV2TrainingEntry(input);
   expect(refreshed?.state === "ready" && refreshed.entry.illustration?.src).toBe(sceneSrc);

   await publishScenes("{");
   const invalid = await fetchPlatformV2TrainingEntry(input);
   expect(invalid.state === "ready" && invalid.entry.illustration).toBeUndefined();

   await publishScenes(acceptedScenes());
   const recovered = await fetchPlatformV2TrainingEntry(input);
   expect(recovered.state === "ready" && recovered.entry.illustration?.src).toBe(sceneSrc);

   await publishScenes('{"dictionarySlug":"demo","bindings":{}}');
   const removed = await fetchPlatformV2TrainingEntry(input);
   expect(removed.state === "ready" && removed.entry.illustration).toBeUndefined();
 }
 expect(rpc.mock.calls.some(([name])=>name==="read_current_training_entry_v1")).toBe(false);
});
