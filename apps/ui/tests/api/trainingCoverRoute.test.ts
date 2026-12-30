import {beforeEach, expect, test, vi} from "vitest";
import {POST} from "@/app/api/training/cover/route";

const {auth, rpc, read} = vi.hoisted(() => ({auth:vi.fn(), rpc:vi.fn(), read:vi.fn()}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase:auth, requirePlatformScope:() => undefined,
  getPlatformServiceSupabase:() => ({supabase:{rpc}}),
  jsonNoStore:(body:unknown, status=200) => Response.json(body,{status}),
}));
vi.mock("@/lib/platform/platformV2Rollout", () => ({platformV2LookupEnabled:() => true}));
vi.mock("@/lib/platform/trainingScenes", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/platform/trainingScenes")>(), readTrainingScenes:read,
}));

const dictionary = "11111111-2222-4333-8444-555555555555";
const material = {kind:"collection",collectionType:"user",id:"11111111-2222-4333-8444-555555555556"};
const src = "/card-scenes/"+"a".repeat(64)+".webp";
const entry = (id:string) => ({id, dictionary_id:dictionary, dictionary_slug:"test", language_code:"nl",
  headword:"paraplu", raw:{_source:{source_entry_key:id}}});
const request = (body:object) => POST(new Request("http://localhost/api/training/cover",
  {method:"POST",body:JSON.stringify({language:"nl",...body})}));
const lookup = (data:unknown) => rpc.mockReturnValue({abortSignal:async () => ({data})});

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({principal:{authKind:"first_party",userId:"owner"}});
  const owned = {src,status:"accept",provider:"owned"};
  read.mockResolvedValue({dictionarySlug:"test",bindings:{
    contextual:{...owned,status:"context",src:src.replace("a".repeat(64),"d".repeat(64))},
    outside:{...owned,src:src.replaceAll("a".repeat(64),"b".repeat(64))}, correct:owned,
    credit:{...owned,provider:"word-atlas",source:"https://example.com",credit:"Word Atlas contributors",
      license:"https://creativecommons.org/licenses/by/4.0/",changes:"Ongewijzigd",src:src.replace("a".repeat(64),"c".repeat(64))},
  }});
});

test("a cover skips contextual scenes even when they are owned and match the collection", async () => {
  lookup({items:[entry("contextual")],page:{matchingEntryIds:["contextual"]}});
  expect(await (await request({material})).json()).toEqual({src:null});
  lookup({items:["contextual","correct"].map(entry),page:{matchingEntryIds:["contextual","correct"]}});
  expect(await (await request({dictionaryIds:[dictionary]})).json()).toEqual({src});
});

test("only matched senses can supply uncredited art, in stable Library order", async () => {
  lookup({items:["outside","credit","correct"].map(entry),page:{matchingEntryIds:["credit","correct"]}});
  const body = {material, userId:"not-owner"};
  expect(await (await request(body)).json()).toEqual({src});
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("lookup_platform_v2_library_material_entries",expect.objectContaining({
    p_user_id:"owner", p_group_limit:12, p_material:material, p_dictionary_ids:null,
  }));
  expect(await (await request(body)).json()).toEqual({src});
});

test("a missing scope, denied collection, wrong dictionary or missing match cannot expand the source",async () => {
  for (const body of [{},{material,dictionaryIds:[dictionary]},{dictionaryIds:[]},{material:{...material,id:"bad"}}])
    expect((await request(body)).status).toBe(400);
  auth.mockResolvedValueOnce({principal:{authKind:"connected_client"}});
  expect((await request({material})).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  for (const data of [{error:"material_not_accessible"}, {items:[entry("correct")],page:{}},
    {items:[entry("correct"),entry("credit")],page:{matchingEntryIds:["credit"]}}]) {
    lookup(data);
    expect(await (await request({material})).json()).toEqual({src:null});
  }
  lookup({items:[entry("correct")],page:{matchingEntryIds:["correct"]}});
  expect(await (await request({dictionaryIds:[material.id]})).json()).toEqual({src:null});
  expect(await (await request({dictionaryIds:[dictionary]})).json()).toEqual({src});
});
