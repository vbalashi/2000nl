import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {afterEach,expect,test,vi} from "vitest";
import {parsePlatformV2LookupRequest} from "@/lib/platform/platformV2LookupRequest";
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
  expect(request.supportsTrainingPresentation).toBe(true);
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

test.each([
  "allowed", "refresh", "refresh-reverse", "refresh-reverse-revoked", "refresh-reverse-primary-fallback",
  "refresh-archived", "refresh-exercise", "revoked", "stale", "unlinked", "other-client", "denied",
  "primary", "cached-ui", "invalid-opt-in",
])(
  "an exact training lookup projects only authorized material (%s)", async scenario => {
    vi.stubEnv("PLATFORM_V2_ACTIONS_ENABLED","true");
    const target = { ...entry(1,"curated","nl"), content_version: 3 };
    const source = { ...entry(2,"curated","nl"), content_version: 4, dictionary_id: "alternate" };
    source.dictionary = {...source.dictionary, id:"alternate", name:"Other", slug:"other"};
    Object.assign(source.raw, { _source: {source_entry_key:"sample"} });
    Object.assign(source.raw.meanings[0], {examples:["An alternate example."]});
    source.platform_v2_identity.contentNodeBindings.push({
      contentNodeId:"example",sourcePath:"raw.meanings[0].examples[0]",kind:"example",
      parentContentNodeId:null,sourceTextFingerprint:"example-fingerprint",
    });
    resourceDir = await mkdtemp(join(tmpdir(), "training-linked-"));
    vi.stubEnv("TRAINING_SCENES_MANIFEST", join(resourceDir, "manifest.json"));
    await publishScenes(JSON.stringify({
      ...JSON.parse(acceptedScenes()), aliases:{other:{sample:"demo-1"}},
    }));
    let checks = 0;
    const reverse = scenario.startsWith("refresh-reverse");
    const mode = reverse ? "definition-to-word" : "word-to-definition";
    const permit = scenario.startsWith("refresh") ? {sessionId: "session", permitId: "permit"} : undefined;
    const rpc = vi.fn(async (name:string, args:any) => {
      if (name === "read_current_training_entry_v1") {
        expect(args).toEqual({p_user_id:"viewer",p_session_id:"session",p_permit_id:"permit"});
        return {data:{items:[target],currentTarget:{...permit,entryId:target.id,cardTypeId:mode,
          ...(scenario === "refresh-exercise" ? {targetId:"exercise"} : {})},page:{}},error:null};
      }
      if (name === "read_platform_v2_presentation_identity") {
        return scenario === "refresh-archived"
          ? {data:null,error:{message:"platform_v2_entry_not_accessible"}}
          : {data:{entries:[target.platform_v2_identity]}, error:null};
      }
      if (name === "read_platform_v2_training_group") {
        const second = args.p_entry_id === source.id;
        if (second && scenario === "denied") return {data:{error:"entry_not_accessible"},error:null};
        return {data:{items:[second ? source : target],page:{selectedTierComplete:true,nextGroupCursor:null}},error:null};
      }
      if (name === "get_platform_v2_card_states_for_entries") {
        return {data:[{entry_id:target.id,card_type_id:mode,state_revision:"revision",in_learning:true}],error:null};
      }
      if (name === "training_presentation") {
        checks++;
        expect(args).toEqual({p_user_id:"viewer",p_card_type_id:mode,p_entry_id:target.id,p_state_revision:"revision"});
        const revoked = scenario === "revoked" || scenario === "refresh-reverse-revoked";
        const primary = scenario === "primary" || (scenario === "refresh-reverse-primary-fallback" && checks > 1);
        const data = scenario === "unlinked" || (revoked && checks > 1) ? null :
          primary ? {entryId:target.id,dictionaryId:"dictionary",dictionaryName:"Demo",sourceVersion:3} :
          {entryId:source.id,dictionaryId:"alternate",dictionaryName:"Other",sourceVersion:scenario === "stale" ? 5 : 4};
        return {data,error:null};
      }
      return {data:[],error:null};
    });
    const supabase = {rpc};
    const auth = {user:{id:"viewer"},principal:{authKind:scenario==="other-client"?"connected_client":"first_party",scopes:new Set(["platform:write"])},supabase};
    const parsed = parsePlatformV2LookupRequest({
      entryId: target.id, cardTypeId: mode, contentLanguageCode: "nl",
      translationTargetLanguageCode: null, intent: "training-review",
      ...(scenario === "cached-ui" ? {} : {
        supportsTrainingPresentation: scenario === "invalid-opt-in" ? "true" : true,
      }),
    }, { allowAuthenticatedEntryId: true });
    if (!parsed.ok) throw new Error(parsed.error);
    const result = await performPlatformV2Lookup({kind:"authenticated",auth:auth as any, service:{supabase} as any},
      parsed.request, undefined, permit);
    if (scenario === "denied" || scenario === "stale") {
      expect(result.status).toBe(503);
      expect(result.payload).toEqual({error:"training_material_unavailable"});
      return;
    }
    expect(result.status).toBe(200);
    const {isPlatformLookupV2Response} = await import("../../../packages/shared/types/platformV2Runtime");
    if (!isPlatformLookupV2Response(result.payload)) throw new Error("invalid response");
    const group = result.payload.groups[0];
    const item = group.entries[0];
    if (item.kind !== "sense-card") throw new Error("missing sense-card");
    const model = buildTrainingSenseCardModel({group,entry:item,interfaceLanguage:"en"});
    expect(model.entryId).toBe(target.id);
    expect(item.card?.stateRevision).toBe("revision");
    if (reverse) {
      expect(rpc.mock.calls.filter(([name, args]) =>
        name === "read_current_training_entry_v1" || name === "training_presentation" ||
        (name === "read_platform_v2_training_group" && args.p_entry_id === source.id),
      ).map(([name]) => name)).toEqual([
        "read_current_training_entry_v1",
        "training_presentation",
        "read_platform_v2_training_group",
        "training_presentation",
      ]);
    }
    const alternate = scenario === "allowed" || scenario === "refresh" || scenario === "refresh-reverse";
    expect(model.definitions[0].text).toBe(alternate ? "Visible definition 2" : "Visible definition 1");
    if (alternate) {
      expect(model.materialSource).toBe("Other");
      expect(model.examples[0].text).toBe("An alternate example.");
      expect(model.illustration?.src).toBe(sceneSrc);
      expect(model.reviewCapabilities[0]?.target).toMatchObject({
        entryId:target.id, cardTypeId:mode, displayedEntryId:source.id,
      });
      expect(checks).toBe(2);
    } else {
      if (permit && !reverse) expect(checks).toBe(0);
      if (scenario === "cached-ui" || scenario === "invalid-opt-in") {
        expect(checks).toBe(0);
        expect(model.reviewCapabilities[0].target).not.toHaveProperty("displayedEntryId");
      }
      const primary = scenario === "primary" || scenario === "refresh-reverse-primary-fallback";
      expect(model.materialSource).toBe(primary ? "Demo" : undefined);
      if (primary) {
        expect(model.reviewCapabilities[0]?.target).toMatchObject({
          entryId:target.id, cardTypeId:mode, displayedEntryId:target.id,
        });
      } else if (reverse) {
        expect(model.reviewCapabilities[0]?.target).toMatchObject({entryId:target.id, cardTypeId:mode});
        expect(model.reviewCapabilities[0]?.target).not.toHaveProperty("displayedEntryId");
      }
      expect(JSON.stringify(result.payload)).not.toContain(source.id);
      expect(JSON.stringify(result.payload)).not.toContain(sceneSrc);
      expect(JSON.stringify(result.payload)).not.toContain("alternate example");
    }
  },
);
