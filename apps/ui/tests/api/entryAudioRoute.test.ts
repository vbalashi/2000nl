import {NextRequest} from "next/server";
import {afterEach,beforeEach,expect,test,vi} from "vitest";
const {auth,rpc,serviceRpc,resolve,scope,rate}=vi.hoisted(()=>({auth:vi.fn(),rpc:vi.fn(),serviceRpc:vi.fn(),resolve:vi.fn(),scope:vi.fn(),rate:vi.fn()}));
vi.mock("@/lib/platform/serverSupabase",()=>({getAuthenticatedSupabase:auth,getPlatformServiceSupabase:()=>({supabase:{rpc:serviceRpc}}),requirePlatformScope:scope,jsonNoStore:(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}})}));
vi.mock("@/lib/audio/ttsCache",()=>({resolvePrivateEntryTtsAudio:resolve}));
vi.mock("@/lib/audio/audioRateLimit",()=>({consumeAudioRateLimit:rate}));
import {POST} from "@/app/api/platform/v2/audio/route";
const id="75600000-0000-4000-8000-000000000001";
const entry={id,headword:"huis",raw:{meanings:[{definition:"woning"}]},dictionary_id:"author",language_code:"nl",content_version:7};
const currentCard={sessionId:"75600000-0000-4000-8000-000000000002",permitId:"75600000-0000-4000-8000-000000000003"};
const bytes=Buffer.from([1,2,3]);
const request=(body:unknown={entryId:id})=>new NextRequest("http://localhost/api/platform/v2/audio",{method:"POST",body:JSON.stringify(body)});
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED","true");
  auth.mockResolvedValue({user:{id:"viewer"},principal:{authKind:"first_party"},supabase:{rpc}});
  rpc.mockResolvedValue({data:entry,error:null});
  serviceRpc.mockResolvedValue({data:{items:[entry]},error:null});
  scope.mockReturnValue(null);rate.mockReturnValue({allowed:true});
  resolve.mockResolvedValue({audio:bytes,cached:false});
});
afterEach(()=>{vi.unstubAllEnvs();});
test.each([false,true])("streams private audio after two live entry checks (cache hit:%s)",async cached=>{
  resolve.mockResolvedValue({audio:bytes,cached});
  const response=await POST(request());
  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-type")).toBe("audio/mpeg");
  expect(response.headers.get("location")).toBeNull();
  expect(resolve).toHaveBeenCalledWith("huis","viewer","nl");
  expect(serviceRpc.mock.calls).toEqual(Array(2).fill(["read_platform_v2_library_group",{p_user_id:"viewer",p_entry_id:id,p_group_entry_bound:100}]));
  expect(rpc).not.toHaveBeenCalled();
});
test("preparation returns no bytes, key or reusable public URL",async()=>{
  const response=await POST(request({entryId:id,prepareOnly:true}));
  expect(await response.json()).toEqual({status:"ready"});
  expect(serviceRpc).toHaveBeenCalledTimes(2);
});
test.each(["revoked","read-error","source-changed"])("denies audio if %s while generation waits",async kind=>{
  let release!:(v:unknown)=>void;
  resolve.mockImplementation(()=>new Promise(r=>{release=r;}));
  const pending=POST(request());
  await vi.waitFor(()=>expect(resolve).toHaveBeenCalledOnce());
  serviceRpc.mockResolvedValue(kind==="revoked"?{data:null,error:null}:kind==="read-error"?{data:null,error:{message:"secret"}}:{data:{items:[{...entry,content_version:8}]},error:null});
  release({audio:bytes,cached:false});
  const response=await pending;
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({error:"entry_audio_not_available"});
});
test("an exact current permit can read a revoked entry without using live browse access",async()=>{
  rpc.mockResolvedValue({data:{items:[entry]},error:null});
  const response=await POST(request({entryId:id,currentCard}));
  expect(response.status).toBe(200);
  for(const call of rpc.mock.calls)expect(call).toEqual(["read_current_training_entry_v1",{p_user_id:"viewer",p_session_id:currentCard.sessionId,p_permit_id:currentCard.permitId}]);
});
test.each(["expired","changed","different-entry"])("current target %s during generation denies delivery",async kind=>{
  rpc.mockResolvedValueOnce({data:{items:[entry]},error:null});
  rpc.mockResolvedValue({data:{items:kind==="expired"?[]:[{...entry,...(kind==="changed"?{content_version:8}:{id:"other"})}]},error:null});
  const response=await POST(request({entryId:id,currentCard}));
  expect(response.status).toBe(404);
});
test.each([{entryId:id,text:"untrusted"},{entryId:"bad"},{entryId:id,prepareOnly:"yes"},{entryId:id,currentCard:{...currentCard,entryId:id}}])("rejects malformed or text-supplied input %j",async body=>{
  const response=await POST(request(body));
  expect(response.status).toBe(400);expect(rpc).not.toHaveBeenCalled();expect(resolve).not.toHaveBeenCalled();
});
test.each(["unauthenticated","connected","flag-off","limited","scope"])("rejects %s before content/provider work",async kind=>{
  if(kind==="unauthenticated")auth.mockResolvedValue(Response.json({error:"unauthorized"},{status:401}));
  if(kind==="connected")auth.mockResolvedValue({user:{id:"viewer"},principal:{authKind:"connected_client"},supabase:{rpc}});
  if(kind==="flag-off")vi.stubEnv("NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED","false");
  if(kind==="limited")rate.mockReturnValue({allowed:false,retryAfterMs:1000});
  if(kind==="scope")scope.mockReturnValue(Response.json({error:"scope"},{status:403}));
  const response=await POST(request({entryId:id,currentCard}));
  expect(response.status).toBe(kind==="unauthenticated"?401:kind==="limited"?429:403);
  expect(rpc).not.toHaveBeenCalled();expect(resolve).not.toHaveBeenCalled();
});
test("provider failures never reveal provider text",async()=>{
  resolve.mockRejectedValue(new Error("secret provider input"));
  const response=await POST(request());
  expect(response.status).toBe(502);expect(await response.json()).toEqual({error:"entry_audio_unavailable"});
});


test.each([false,true])("node audio is re-resolved after generation (binding remains valid:%s)",async valid=>{
  const node={contentNodeId:"75600000-0000-4000-8000-000000000004",sourceTextFingerprint:"node-fingerprint"};
  const source={...entry,raw:{meanings:[{examples:["Een huis."]}]},platform_v2_identity:{entryId:id,contentNodeBindings:[{...node,kind:"example",sourcePath:"raw.meanings[0].examples[0]"}]}};
  rpc.mockResolvedValueOnce({data:{items:[source]},error:null});
  rpc.mockResolvedValue({data:{items:[valid?source:{...source,platform_v2_identity:{entryId:id,contentNodeBindings:[]}}]},error:null});
  const response=await POST(request({entryId:id,currentCard,node}));
  expect(resolve).toHaveBeenCalledWith("Een huis.","viewer","nl");
  expect(response.status).toBe(valid?200:404);
});


test.each([6,7])("presentation source version%s must match before generation",async sourceVersion=>{
  const response=await POST(request({entryId:id,sourceVersion}));
  expect(response.status).toBe(sourceVersion===7?200:404);
  if(sourceVersion!==7)expect(resolve).not.toHaveBeenCalled();
});

// The legacy browse RPC omits content_version; library presentations include it.
test("library audio reads the versioned library source used by its presentation",async()=>{
  const {content_version: _version,...legacyEntry}=entry;
  rpc.mockResolvedValue({data:legacyEntry,error:null});
  serviceRpc.mockResolvedValue({data:{items:[entry]},error:null});
  const response=await POST(request({entryId:id,sourceVersion:7}));
  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect(rpc).not.toHaveBeenCalled();
});

test("a missing prepared headword in a partial bundle never triggers speech", async () => {
  const {mkdtemp,writeFile,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const root=await mkdtemp(tmpdir()+"/entry-audio-");
  const item={...entry,dictionary_slug:"synthetic",raw:{_source:{source_entry_key:"unrecorded"}}};
  rpc.mockResolvedValue({data:{items:[item]},error:null});
  try {
    vi.stubEnv("PREPARED_DICTIONARY_AUDIO_ROOT",root);
    await writeFile(root+"/manifest.json",JSON.stringify({
      schema:"prepared-dictionary-audio-v1",dictionarySlug:"synthetic",bindings:{},
    }));
    for (const extra of [{prepareOnly:true}, {}, {pronunciationId:"default"}]) {
      const response=await POST(request({entryId:id,currentCard,...extra}));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({error:"entry_audio_not_available"});
    }
    const list=await POST(request({entryId:id,currentCard,listPronunciations:true}));
    expect(await list.json()).toEqual({pronunciations:[]});
    expect(resolve).not.toHaveBeenCalled();

    rpc.mockResolvedValue({data:{items:[{...item,dictionary_slug:"unconfigured"}]},error:null});
    const playback=await POST(request({entryId:id,currentCard}));
    expect(playback.status).toBe(200);
    expect(playback.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await playback.arrayBuffer())).toEqual(bytes);
    expect(resolve).toHaveBeenCalledExactlyOnceWith("huis","viewer","nl");
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

test("AudioFilms reads only prepared headwords, with authorization checked again before streaming", async()=>{
  const {mkdtemp,writeFile,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {createHash}=await import("node:crypto");
  const root=await mkdtemp(tmpdir()+"/entry-audio-");
  const sha=(text:string|Buffer)=>createHash("sha256").update(text).digest("hex");
  const item={...entry,dictionary_slug:"synthetic",raw:{_source:{source_entry_key:"native"}}};
  auth.mockResolvedValue({user:{id:"viewer"},principal:{authKind:"connected_client",connectedClientId:"audiofilms_server"},supabase:{rpc}});
  serviceRpc.mockResolvedValue({data:{items:[item]},error:null});
  try {
    vi.stubEnv("PREPARED_DICTIONARY_AUDIO_ROOT",root);
    expect((await POST(request())).status).toBe(404);
    expect(scope).toHaveBeenCalledWith(expect.anything(),"platform:read");
    await writeFile(root+"/manifest.json",JSON.stringify({schema:"prepared-dictionary-audio-v1",dictionarySlug:"synthetic",bindings:{}}));
    expect((await POST(request())).status).toBe(404);
    expect(resolve).not.toHaveBeenCalled();
    await writeFile(root+"/asset.mp3",bytes);
    await writeFile(root+"/manifest.json",JSON.stringify({schema:"prepared-dictionary-audio-v1",dictionarySlug:"synthetic",bindings:{native:{assetPath:"asset.mp3",sha256:sha(bytes),textSha256:sha("huis")}}}));
    const {preparedAudioAvailability}=await import("@/lib/audio/preparedDictionaryAudio");
    const available=await preparedAudioAvailability();
    expect(available(item)).toBe(true);
    expect(available({...item,headword:"huizen"})).toBe(false);
    const response=await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    for(const extra of [{node:{}},{currentCard},{prepareOnly:true},{text:"other"},{listPronunciations:true},{pronunciationId:"fr-CA"}])
      expect((await POST(request({entryId:id,...extra}))).status).toBe(400);
    serviceRpc.mockResolvedValueOnce({data:{items:[item]}}).mockResolvedValueOnce({data:{items:[]}});
    expect((await POST(request())).status).toBe(404);
    await writeFile(root+"/asset.mp3","broken");
    expect((await POST(request())).status).toBe(404);
    expect(resolve).not.toHaveBeenCalled();
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("the authorized entry selects its catalog pack and a changed package cannot trigger paid speech", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { createHash } = await import("node:crypto");
  const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
  const root = await mkdtemp(tmpdir() + "/entry-audio-catalog-");
  const item = { ...entry, language_code: "fr", dictionary_slug: "fixture", headword: "chat",
    raw: { _source: { source_entry_key: "native" }, lexical_v1: { unit_headword:"chat noir" } } };
  serviceRpc.mockResolvedValue({ data: { items: [item] }, error: null });
  try {
    vi.stubEnv("PREPARED_DICTIONARY_AUDIO_ROOT", root);
    await mkdir(root + "/release");
    const manifest = JSON.stringify({ schema: "prepared-dictionary-audio-v1", dictionarySlug: "fixture",
      bindings: { native: { assetPath: "test.mp3", sha256: sha(bytes), textSha256: sha("chat noir") } } });
    await writeFile(root + "/release/manifest.json", manifest);
    await writeFile(root + "/release/test.mp3", bytes);
    await writeFile(root + "/manifest.json", JSON.stringify({
      schema: "prepared-dictionary-audio-catalog-v1",
      dictionaries: [{ dictionarySlug: "fixture", language: "fr", defaultLocale: "fr-CA",
        variants: [{ locale: "fr-CA", directory: "release", manifestSha256: sha(manifest) }] }],
    }));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    expect(serviceRpc).toHaveBeenCalledTimes(2);
    const {preparedAudioAvailability}=await import("@/lib/audio/preparedDictionaryAudio");
    const hasRecording=await preparedAudioAvailability([item]);
    expect(hasRecording(item)).toBe(true);
    const changed={...item,raw:{...item.raw,lexical_v1:{unit_headword:"chat sauvage"}}};
    expect(hasRecording(changed)).toBe(false);
    const list = await POST(request({entryId: id, listPronunciations: true}));
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({pronunciations: [{id:"fr-CA",locale:"fr-CA",isDefault:true}]});
    expect((await POST(request({entryId:id, pronunciationId:"fr-FR"}))).status).toBe(404);
    const chosen = await POST(request({entryId:id, pronunciationId:"fr-CA"}));
    expect(Buffer.from(await chosen.arrayBuffer())).toEqual(bytes);
    for (const extra of [{}, {pronunciationId:"fr-CA"}, {listPronunciations:true}]) {
      for (const latest of [changed, {...item,raw:{...item.raw,_source:{source_entry_key:"another"}}}]) {
        serviceRpc.mockResolvedValueOnce({data:{items:[item]}})
          .mockResolvedValueOnce({data:{items:[latest]}});
        expect((await POST(request({entryId:id,...extra}))).status).toBe(404);
      }
    }
    serviceRpc.mockResolvedValueOnce({data:{items:[{...item,raw:{_source:{source_entry_key:"missing"}}}]}});
    expect((await POST(request())).status).toBe(404);
    await writeFile(root + "/release/manifest.json", manifest + " ");
    expect((await POST(request())).status).toBe(502);
    expect(resolve).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each([
  {pronunciationId:"../file"}, {pronunciationId:""}, {pronunciationId:null},
  {pronunciationId:"fr-FR",node:{}}, {pronunciationId:"fr-FR",listPronunciations:true},
  {listPronunciations:false}, {listPronunciations:true,prepareOnly:true}, {listPronunciations:true,node:{}},
])("rejects ambiguous pronunciation request %j before reading an entry", async extra => {
  expect((await POST(request({entryId:id,...extra}))).status).toBe(400);
  expect(serviceRpc).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
});

test("discovery and explicit requests never trigger speech for an unconfigured entry", async () => {
  vi.stubEnv("PREPARED_DICTIONARY_AUDIO_ROOT", "");
  const r = await POST(request({entryId:id,listPronunciations:true}));
  expect(await r.json()).toEqual({pronunciations:[]});
  expect((await POST(request({entryId:id,pronunciationId:"en-GB"}))).status).toBe(404);
  expect(resolve).not.toHaveBeenCalled();
});
