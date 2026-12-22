import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { auth, rpc, bindings } = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), bindings: vi.fn() }));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: auth,
  jsonNoStore: (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } }),
}));
vi.mock("@/app/games/server", async importOriginal => ({
  ...await importOriginal<typeof import("@/app/games/server")>(),
  gameBindings: bindings,
}));

import { GET, POST } from "@/app/games/words/route";

const id = "74376524-6086-41f2-b085-9ae18110bce0";
const partner = "cdfbd425-d177-419f-9216-ea2c6e422b43";
const filters = { parts: ["noun"], article: "het", sort: "written",
  vocabulary: { mode: "all", materialKinds: [], profile: "spoken", from: 1, to: 100, meanings: 1 } };
const base = { all: true, groups: [], total: 2501, query: "", category: "browse", language: "nl", dictionaryIds: null, filters };
const result = { total: 2501, articleCount: 2501, meaningCount: 3000, entryIds: [id] };
const submit = (body: unknown) =>
  POST(new NextRequest("http://localhost/games/words", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WORD_GAMES_DIR", "test");
  auth.mockResolvedValue({ supabase: { rpc }, principal: { authKind: "first_party" } });
  rpc.mockReturnValue({ abortSignal: async () => ({ data: result, error: null }) });
  bindings.mockResolvedValue({ q1: { entryId: id }, q2: { entryId: id, partnerEntryId: partner } });
});
afterEach(() => { vi.unstubAllEnvs(); });

test("one scoped read for the full selection, including both candidate senses and all filters", async () => {
  const material = { kind: "collection", id, collectionType: "curated" };
  const response = await submit({ ...base, category: "headwords", query: " bank ", material });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(result);
  expect(rpc).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledWith("word_games_scope_v1", {
    p_candidates: [id, partner], p_all: true, p_groups: [], p_query: "bank",
    p_dictionaries: null, p_filters: filters, p_material: material,
  });
});

test.each([true, false])("preserves explicit groups and exclusions, all=%s", async all => {
  const data = { ...result, articleCount: all ? 2500 : 1, entryIds: [] };
  rpc.mockReturnValueOnce({ abortSignal: async () => ({ data }) });
  const response = await submit({ ...base, all, groups: [partner], dictionaryIds: [id] });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(data);
  expect(rpc).toHaveBeenCalledWith("word_games_scope_v1", expect.objectContaining({
    p_dictionaries: [id], p_all: all, p_groups: [partner],
  }));
});

test("rejects account overrides, wider malformed scopes and client-supplied candidates", async () => {
  for (const change of [{ userId: id }, { candidates: [id] }, { query: "bank" }, { category: "headwords" },
    { groups: [id, id] }, { groups: ["not-a-uuid"] }, { all: false }, { filters: undefined }, { language: "en" },
    { material: { kind: "label", id }, dictionaryIds: [id] }, { filters: { parts: ["verb"], article: "het" } },
    { groups: Array(201).fill(id) }, { total: 0 }, { dictionaryIds: undefined }]) {
    expect((await submit({ ...base, ...change })).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(bindings).not.toHaveBeenCalled();
});

test("a stale count, invalid membership or unavailable index never opens unfiltered material", async () => {
  expect((await submit({ ...base, total: 2500 })).status).toBe(409);
  rpc.mockReturnValueOnce({ abortSignal: async () => ({ error: { code: "40001" } }) });
  expect((await submit(base)).status).toBe(409);
  for (const change of [{ articleCount: 2500 }, { meaningCount: 10 }, { entryIds: ["extra"] }]) {
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: { ...result, ...change } }) });
    expect((await submit(base)).status).toBe(503);
  }
  bindings.mockRejectedValueOnce(new Error("private path"));
  const failure = await submit(base);
  expect(failure.status).toBe(503);
  expect(await failure.text()).not.toContain("private path");
});

test("anonymous and connected clients cannot resolve game membership", async () => {
  auth.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await submit(base)).status).toBe(401);
  auth.mockResolvedValueOnce({ principal: { authKind: "connected_client" } });
  expect((await submit(base)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  expect(bindings).not.toHaveBeenCalled();
});

test("the Games home uses only visible bound meanings, without fetching the article index", async () => {
  const request = () => new NextRequest("http://localhost/games/words?scope=all");
  const response = await GET(request());
  expect(await response.json()).toEqual([id]);
  expect(rpc).toHaveBeenCalledWith("word_games_scope_v1", expect.objectContaining({
    p_candidates: [id, partner], p_all: true, p_groups: [], p_dictionaries: null,
  }));
  rpc.mockReturnValueOnce({abortSignal: async () => ({data: {entryIds: ["unexpected"]}})});
  expect((await GET(request())).status).toBe(503);
  rpc.mockReturnValueOnce({abortSignal: async () => ({data: {entryIds: []}})});
  expect(await (await GET(request())).json()).toEqual([]);
});

test("learning reads only accessible game candidates with a separate subset of started meanings", async () => {
  const request = () => new NextRequest("http://localhost/games/words?scope=learning");
  const data = {entryIds: [id, partner], learningIds: [partner]};
  rpc.mockReturnValueOnce({abortSignal: async () => ({data})});
  const response = await GET(request());
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(data);
  expect(rpc).toHaveBeenCalledWith("word_games_learning_v1", {p_candidates: [id, partner]});
  for (const bad of [result, {entryIds: [id], learningIds: [partner]}, {entryIds: ["unknown"], learningIds: []}]) {
    rpc.mockReturnValueOnce({abortSignal: async () => ({data: bad})});
    expect((await GET(request())).status).toBe(503);
  }
  rpc.mockReturnValueOnce({abortSignal: async () => ({data: {...data, learningIds: []}})});
  expect(await (await GET(request())).json()).toEqual({...data, learningIds: []});
});
