import { beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.fn(), service = vi.fn(), rpc = vi.fn(), read = vi.fn(), enabled = vi.fn();
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: auth, getPlatformServiceSupabase: service,
  jsonNoStore: (body: unknown, status = 200) => Response.json(body, { status }),
}));
vi.mock("@/lib/platform/platformV2Rollout", () => ({ platformV2ActionsEnabled: enabled }));
const { GET, POST, PUT, DELETE } = await import("@/app/api/library/bulk-known/route");
const { POST: knowledge } = await import("@/app/api/library/meaning-knowledge/route");

const id = "a0000000-0000-4000-8000-000000000001";
const planId = "a0000000-0000-4000-8000-000000000002";
const other = "a0000000-0000-4000-8000-000000000003";
const url = "http://localhost/api/library/bulk-known";
const request = (method: string, value: unknown, path = url) =>
  new NextRequest(path, { method, body: JSON.stringify(value) });
const post = (body: unknown) => POST(request("POST", body));
const get = (suffix = "?planId=" + planId) => GET(new NextRequest(url + suffix));
const principal = { userId: "server-account", authKind: "first_party" };
const input = {
  groups: [id], all: false, language: "nl", query: "", category: "browse", dictionaryIds: null,
  filters: { parts: [], article: null }, action: "mark", directions: ["word-to-definition", "definition-to-word"],
};
const counts = {
  planId, articleCount: 1, meaningCount: 2, changedMeaningCount: 1, changedDirectionCount: 1,
  protectedDirectionCount: 0, knownBefore: 1, knownAfter: 2,
};
const preview = { ...counts, status: "preview", knownInDirection: 1 };
const committed = { ...counts, status: "committed" };
const undone = { ...counts, status: "undone", knownBefore: 2, knownAfter: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  enabled.mockReturnValue(true);
  auth.mockResolvedValue({ principal, supabase: { rpc: read } });
  service.mockReturnValue({ supabase: { rpc } });
  rpc.mockResolvedValue({ data: preview });
});

test("resolves explicit articles through the authenticated principal, exposing only preview counts", async () => {
  rpc.mockResolvedValueOnce({ data: { ...preview, privateRows: [other], cardVersions: ["private"] } });
  const result = await post({ ...input, dictionaryIds: [other] });
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual(preview);
  expect(rpc).toHaveBeenCalledWith("prepare_words_known_as_principal_v1", {
    p_user_id: principal.userId, p_groups: input.groups, p_all: false, p_query: "", p_category: "browse",
    p_language: "nl", p_material: null, p_filters: input.filters, p_dictionaries: [other],
    p_action: "mark", p_directions: input.directions,
  });
});

test("passes all-except, vocabulary, source and single direction together without widening", async () => {
  const filters = {
    article: "de", parts: ["noun"], sort: "recent",
    vocabulary: { mode: "frequency", from: 10, to: 94, profile: "spoken", meanings: 2, materialKinds: ["word"] },
  };
  for (const material of [
    { kind: "label", id: other },
    { kind: "collection", id: other, collectionType: "user" },
    { kind: "collection", id: other, collectionType: "curated", progress: "remaining", contains: "kat" },
  ]) {
    const result = await post({
      ...input, material, filters, query: " kat ", category: "headwords", all: true,
      action: "remove", directions: ["definition-to-word"],
    });
    expect(result.status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("prepare_words_known_as_principal_v1", {
      p_user_id: principal.userId, p_groups: [id], p_all: true, p_query: "kat", p_category: "headwords",
      p_language: "nl", p_material: material, p_filters: filters, p_dictionaries: null,
      p_action: "remove", p_directions: ["definition-to-word"],
    });
  }
  expect((await post({ ...input, groups: [], all: true })).status).toBe(200);
  expect((await post({ ...input, dictionaryIds: [] })).status).toBe(200);
  expect(rpc.mock.calls.at(-1)?.[1].p_dictionaries).toEqual([]);
});

test("rejects malformed or oversized selections before obtaining a service client", async () => {
  const material = { kind: "collection", id, collectionType: "user" };
  for (const change of [
    { userId: other }, { entryIds: [other] }, { planId }, { directions: [] }, { directions: ["direct"] },
    { directions: ["definition-to-word", "definition-to-word"] }, { directions: null }, { action: "undo" },
    { groups: [] }, { groups: ["broken"] }, { groups: [id, id.toUpperCase()] }, { all: 1 },
    { all: true, groups: Array.from({ length: 201 }, (_, n) => id.slice(0, -3) + String(n).padStart(3, "0")) },
    { language: "" }, { category: "definitions" }, { category: "headwords", query: " " }, { query: "x".repeat(201) },
    { filters: undefined }, { filters: null }, { filters: { article: "de" } }, { filters: { unknown: true } },
    { filters: { vocabulary: {} } }, { dictionaryIds: undefined }, { dictionaryIds: [id], material },
    { material: { ...material, owner: other } }, { material: null },
    { material: { ...material, progress: "started" } }, { material: { ...material, progress: "known", contains: [] } },
  ]) expect((await post({ ...input, ...change })).status).toBe(400);
  expect((await post({ ...input, query: "x".repeat(32769) })).status).toBe(413);
  expect(service).not.toHaveBeenCalled();
});

test("requires a first-party session on preview, commit, undo, reconciliation and the page read", async () => {
  for (const execute of [
    () => post(input), () => PUT(request("PUT", { planId })), () => DELETE(request("DELETE", { planId })),
    () => get(), () => knowledge(request("POST", { language: "nl", entryIds: [id] })),
  ]) {
    auth.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect((await execute()).status).toBe(401);
    auth.mockResolvedValueOnce({ principal: { ...principal, authKind: "connected_client" } });
    expect((await execute()).status).toBe(403);
  }
  expect(service).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

test("a disabled action rollout still allows read-only reconciliation", async () => {
  enabled.mockReturnValue(false);
  expect((await post(input)).status).toBe(503);
  expect((await PUT(request("PUT", { planId }))).status).toBe(503);
  expect((await DELETE(request("DELETE", { planId }))).status).toBe(503);
  rpc.mockResolvedValueOnce({ data: committed });
  expect(await (await get()).json()).toEqual(committed);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("confirm and undo use only the immutable plan, read never executes pending plans", async () => {
  for (const body of [null, {}, { planId: "wrong" }, { planId, userId: other }, { planId, directions: [] }]) {
    expect((await PUT(request("PUT", body))).status).toBe(400);
    expect((await DELETE(request("DELETE", body))).status).toBe(400);
  }
  expect((await get("?planId=" + id + "&planId=" + other)).status).toBe(400);
  expect((await get("?planId=" + id + "&userId=" + other)).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  const args = { p_user_id: principal.userId, p_plan_id: planId };
  for (const status of ["unknown", "pending", "expired"]) {
    rpc.mockResolvedValueOnce({ data: { ...counts, status } });
    expect(await (await get()).json()).toEqual({ planId, status });
    expect(rpc).toHaveBeenLastCalledWith("read_words_known_as_principal_v1", args);
  }
  rpc.mockResolvedValueOnce({ data: committed });
  expect(await (await PUT(request("PUT", { planId }))).json()).toEqual(committed);
  expect(rpc).toHaveBeenLastCalledWith("confirm_words_known_as_principal_v1", args);
  rpc.mockResolvedValueOnce({ data: undone });
  expect(await (await DELETE(request("DELETE", { planId }))).json()).toEqual(undone);
  expect(rpc).toHaveBeenLastCalledWith("undo_words_known_as_principal_v1", args);
});

test.each([
  ["40001", "sensitive details", 409, "selection_changed"],
  ["22023", "selection_changed", 409, "selection_changed"],
  ["22023", "selection_too_broad", 422, "selection_too_broad"],
  ["42501", "sensitive details", 404, "selection_unavailable"],
  ["57014", "sensitive details", 503, "bulk_unavailable"],
])("maps %s %s without leaking data", async (code, message, status, error) => {
  rpc.mockResolvedValueOnce({ data: null, error: { code, message } });
  const result = await post(input);
  expect(result.status).toBe(status);
  expect(await result.json()).toEqual({ error });
});

test("never accepts a different plan or inconsistent counts as a successful write", async () => {
  for (const data of [null, preview, { ...committed, planId: other }, { ...committed, knownAfter: 3 },
    { ...committed, changedMeaningCount: -1 }, { ...committed, changedDirectionCount: 3 }]) {
    rpc.mockResolvedValueOnce({ data });
    expect((await PUT(request("PUT", { planId }))).status).toBe(503);
  }
  rpc.mockResolvedValueOnce({ data: committed });
  expect((await DELETE(request("DELETE", { planId }))).status).toBe(503);
  rpc.mockResolvedValueOnce({ data: { ...preview, knownInDirection: 0 } });
  expect((await post(input)).status).toBe(503);
});

test("known badges use the caller's own RPC and omit inaccessible entries", async () => {
  const send = (body: unknown) => knowledge(request("POST", body));
  const body = { language: "nl", entryIds: [id, other] };
  for (const change of [{ userId: id }, { language: null }, { entryIds: [] },
    { entryIds: [id, id.toUpperCase()] }, { entryIds: ["invalid"] }])
    expect((await send({ ...body, ...change })).status).toBe(400);
  expect(read).not.toHaveBeenCalled();
  const row = { id, learningId: other, known: true };
  for (const data of [[{ ...row, internal: true }], [row, row], [{ ...row, id: planId }], [{ ...row, known: 1 }]]) {
    read.mockReturnValueOnce({ abortSignal: () => ({ data }) });
    const result = await send(body);
    expect(read).toHaveBeenLastCalledWith("read_meaning_knowledge_v1", { p_entry_ids: [id, other], p_language_code: "nl" });
    if (data.length === 1 && "internal" in data[0]) expect(await result.json()).toEqual([row]);
    else expect(result.status).toBe(503);
  }
  expect(service).not.toHaveBeenCalled();
});
