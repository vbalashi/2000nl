import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";
import { GET } from "@/app/api/library/collection-words/route";

const mock = vi.hoisted(() => ({auth:vi.fn(), rpc:vi.fn(), scope:vi.fn(), abort:vi.fn()}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase:mock.auth, requirePlatformScope:mock.scope,
  jsonNoStore:(body:unknown,status=200) => Response.json(body,{status,headers:{"cache-control":"no-store"}}),
}));
const id = "75600000-0000-4000-8000-000000000001";
const scope = {id, kind:"received", language:"nl"};
const coverage = {...scope, known:0, started:1, total:1};
const word = {id, word:"bank", definition:"Zitmeubel", dictionaryId:null, groupId:null, part:"zn", known:false};
const request = (view="words",suffix="") => new NextRequest(
  "http://localhost/api/library/collection-words?" + new URLSearchParams({...scope,view}) + suffix,
);
beforeEach(() => {
  vi.resetAllMocks();
  mock.auth.mockResolvedValue({principal:{authKind:"first_party"},supabase:{rpc:mock.rpc}});
  mock.scope.mockReturnValue(null);
  mock.rpc.mockReturnValue({abortSignal:mock.abort});
  mock.abort.mockResolvedValue({data:{...coverage,words:[word]},error:null});
});

test("authorizes a single scope and never returns word details from a summary read", async () => {
  const full = await GET(request());
  expect(full.headers.get("cache-control")).toBe("no-store");
  expect(await full.json()).toEqual({...coverage,words:[word]});
  expect(mock.rpc).toHaveBeenCalledWith("read_collection_words_v1",{
    p_list_id:id,p_kind:"received",p_language_code:"nl",p_summary:false,
  });
  expect(await (await GET(request("summary"))).json()).toEqual(coverage);
  expect(mock.rpc).toHaveBeenLastCalledWith("read_collection_words_v1",expect.objectContaining({p_summary:true}));
  expect((await GET(request("words","&kind=user"))).status).toBe(400);
  expect((await GET(request("words","&owner=invalid"))).status).toBe(400);
  expect((await GET(request("missing"))).status).toBe(400);
  mock.auth.mockResolvedValueOnce({principal:{authKind:"connected_client"}});
  expect((await GET(request())).status).toBe(403);
  expect(mock.rpc).toHaveBeenCalledTimes(2);
});

test("distinguishes empty, revoked, incomplete, duplicate, inconsistent and failed reads", async () => {
  mock.abort.mockResolvedValueOnce({data:{...scope,known:0,started:0,total:0,words:[]}});
  expect((await GET(request())).status).toBe(200);
  mock.abort.mockResolvedValueOnce({data:null,error:null});
  expect((await GET(request())).status).toBe(404);
  for (const data of [
    {...coverage,words:[]}, {...coverage,total:2,words:[word,word]}, {...coverage,known:1,words:[word]},
    {...coverage,started:2,words:[word]}, {...coverage,kind:"user",words:[word]},
  ]) {
    mock.abort.mockResolvedValueOnce({data,error:null});
    expect((await GET(request())).status).toBe(503);
  }
  mock.abort.mockRejectedValueOnce(new Error("timeout"));
  expect((await GET(request())).status).toBe(503);
});
