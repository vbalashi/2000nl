/** @vitest-environment node */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST as ask } from "../app/api/library/card-assistant/route";
import { POST as dictate } from "../app/api/audio/dictation/route";
import { withSelectionAllowance, withAssistantAllowance } from "@/lib/platform/assistantAccess";

const { authenticate, rpc } = vi.hoisted(() => ({ authenticate: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: authenticate,
  getPlatformServiceSupabase: () => ({ supabase: { rpc } }),
  jsonNoStore: (body: unknown, status = 200) => Response.json(body, { status }),
}));
const operationId = "106e44a5-c2c0-49bd-99d4-60c39d92910e";
const request = (method = "POST") => new NextRequest("http://localhost/api", { method, headers: { "X-Dilum-Operation-Id": operationId } });
const user = { id: "fd040de6-d97a-4b4c-ab20-600534e00072", user_metadata: { subscription_tier: "premium" } };
const identity = (authKind: string) => ({ principal: { authKind, userId: user.id }, user, supabase: { rpc } });
const allowances = { premium: false, manualUntil: null, aiRepliesRemaining: 2, dictationsRemaining: 10, personalMeaningsRemaining: 100 };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.resetAllMocks();
  authenticate.mockResolvedValue(identity("first_party"));
  rpc.mockImplementation(async (name: string) => ({
    data: name === "settle_assistant_allowance_v1" ? true : { ...allowances, decision: "reserved" },
    error: null,
  }));
});

it("reads server-owned plan and all three balances for the authenticated account", async () => {
  expect(await (await GET(request("GET"))).json()).toEqual({ allowed: true, userId: user.id, allowances });
  expect(rpc).toHaveBeenCalledWith("read_assistant_allowances_v1", expect.objectContaining({ p_user: user.id }));
});

it.each([[ask, "ai_reply"], [dictate, "dictation"]] as const)("denies exhausted or disconnected work before reading the body", async (route, feature) => {
  rpc.mockResolvedValue({ data: { ...allowances, decision: "exhausted" }, error: null });
  expect((await route(request())).status).toBe(403);
  expect(rpc).toHaveBeenCalledWith("reserve_assistant_allowance_v1",
    expect.objectContaining({ p_user: user.id, p_feature: feature, p_operation: operationId }));
  expect(rpc).not.toHaveBeenCalledWith("settle_assistant_allowance_v1", expect.anything());
  authenticate.mockResolvedValue(identity("connected_client"));
  expect((await route(request())).status).toBe(403);
  authenticate.mockResolvedValue(new Response(null, { status: 401 }));
  expect((await route(request())).status).toBe(401);
});

it("does not re-run work for a duplicate operation", async () => {
  rpc.mockResolvedValue({ data: { decision: "duplicate" }, error: null });
  const work = vi.fn();
  expect((await withAssistantAllowance(request(), "ai_reply", work)).status).toBe(409);
  expect(work).not.toHaveBeenCalled();
});

it.each([
  { response: Response.json({ message: "Een woord." }), success: true },
  { response: Response.json({ message: "Try another topic", outOfScope: true }), success: false },
  { response: Response.json({ error: "provider_failed" }, { status: 502 }), success: false },
])("settles an AI reply according to usability, once", async ({ response, success }) => {
  const work = vi.fn().mockResolvedValue(response);
  await withAssistantAllowance(request(), "ai_reply", work);
  expect(work).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("settle_assistant_allowance_v1", {
    p_user: user.id, p_feature: "ai_reply", p_operation: operationId, p_success: success,
  });
});

it("marks a delivered provider result as uncertain if its settlement is unavailable", async () => {
  rpc.mockResolvedValueOnce({ data: { ...allowances, decision: "reserved" }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "database transport unavailable" } });
  const response = await withAssistantAllowance(request(), "ai_reply", async () => Response.json({ message: "Een woord." }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "assistant_operation_unconfirmed" });
});

// DB426 accepts at most 20 distinct terms per call. The duplicate still has a row in the preview.
const fillerTerms = Array.from({ length: 19 }, (_, i) => "woord" + i);
const firstChunk = ["soep", ...fillerTerms];
const lastChunk = ["boek"];
const terms = ["soep", "SOEP", ...fillerTerms, ...lastChunk];
const misses = fillerTerms.map(() => "missing");
const unavailable = fillerTerms.map(() => "unavailable");

it.each([
  { chunks: ["error", "error"], settled: false, rows: [] },
  { chunks: ["malformed", "throw"], settled: false, rows: [] },
  { chunks: ["empty", "empty"], settled: true, rows: ["missing", "duplicate", ...misses, "missing"] },
  { chunks: ["hit", "error"], settled: true, rows: ["found", "duplicate", ...misses, "unavailable"] },
  { chunks: ["error", "hit"], settled: true, rows: ["unavailable", "duplicate", ...unavailable, "found"] },
])("settles a Free collection preview according to its verified chunks ($chunks)", async ({ chunks, settled, rows }) => {
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "");
  vi.stubEnv("TRANSLATION_PROMPTS_JSON", JSON.stringify({ "personal_card_search_v1.txt": "Select a tool." }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    choices: [{ message: { tool_calls: [{ id: "batch", function: {
      name: "prepare_collection_addition", arguments: JSON.stringify({ terms }),
    } }] } }],
  })));
  rpc.mockImplementation((name: string, args: { p_terms?: string[] }) => {
    if (name === "read_personal_collection_catalog_v2") {
      return { abortSignal: async () => ({ data: { revision: 1, nextCursor: null, collections: [] }, error: null }) };
    }
    if (name === "assistant_collection_terms_v1" && args.p_terms) {
      const requested = args.p_terms;
      const outcome = chunks[requested[0] === firstChunk[0] ? 0 : 1];
      return { abortSignal: async () => {
        if (outcome === "error") return { data: null, error: { message: "unavailable" } };
        if (outcome === "malformed") return { data: null, error: null };
        if (outcome === "throw") throw new Error("lookup transport");
        return { data: requested.map((term, index) => ({ term, candidates: outcome === "hit" && index === 0 ? [{
          entryId: "68100000-0000-4000-8000-000000000001", dictionaryId: "68100000-0000-4000-8000-000000000002",
          word: term, dictionary: "Demo", definition: "Een definitie.",
        }] : [] })), error: null };
      } };
    }
    if (name === "reserve_assistant_allowance_v1") return Promise.resolve({ data: { ...allowances, decision: "reserved" } });
    if (name === "settle_assistant_allowance_v1") return Promise.resolve({ data: true });
    throw new Error("Unexpected RPC " + name);
  });
  const response = await ask(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST", headers: { "X-Dilum-Operation-Id": operationId },
    body: JSON.stringify({ surface: "global", intent: "global-request", languageCode: "nl", interfaceLanguage: "en",
      word: "", definition: "", question: "Add these words to my collection: " + terms.join(", ") }),
  }));
  expect(rpc.mock.calls.filter(([name]) => name === "assistant_collection_terms_v1")).toEqual(
    [firstChunk, lastChunk].map(p_terms => ["assistant_collection_terms_v1", { p_user: user.id, p_language: "nl", p_terms }]),
  );
  expect(response.status).toBe(settled ? 200 : 502);
  const result = await response.json();
  if (settled) expect(result.collectionAddition.rows.map((row: { term: string; status: string }) => [row.term, row.status]))
    .toEqual(terms.map((term, index) => [term, rows[index]]));
  else expect(result).toEqual({ error: "search_failed" });
  expect(rpc.mock.calls.filter(([name]) => name === "reserve_assistant_allowance_v1")).toHaveLength(1);
  expect(rpc.mock.calls.filter(([name]) => name === "settle_assistant_allowance_v1")).toEqual([
    ["settle_assistant_allowance_v1", { p_user: user.id, p_feature: "ai_reply", p_operation: operationId, p_success: settled }],
  ]);
});

it("limits selection analysis to the AudioFilms grant and does not open the first-party chat", async () => {
  const grant = (client: string, scopes: string[]) => ({ ...identity("connected_client"),
    principal: { authKind: "connected_client", connectedClientId: client, scopes: new Set(scopes), userId: user.id } });
  const work = vi.fn(async () => Response.json({message:"Een vorm van het woord."}));
  const scopes = ["platform:read", "platform:write"];
  authenticate.mockResolvedValue(grant("other", scopes));
  expect((await withSelectionAllowance(request(), work)).status).toBe(403);
  authenticate.mockResolvedValue(grant("audiofilms_web", ["platform:read"]));
  expect((await withSelectionAllowance(request(), work)).status).toBe(403);
  authenticate.mockResolvedValue(grant("audiofilms_web", scopes));
  expect((await withAssistantAllowance(request(), "ai_reply", work)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  expect((await withSelectionAllowance(request(), work)).status).toBe(200);
  expect(work).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("settle_assistant_allowance_v1", expect.objectContaining({p_success:true,p_feature:"ai_reply"}));
});

it("accepts a missing personal balance and retains the two metered features", async () => {
  const { personalMeaningsRemaining: _unused, ...current } = allowances;
  rpc.mockResolvedValue({ data: current });
  expect((await (await GET(request("GET"))).json()).allowances).toEqual({ ...current, personalMeaningsRemaining: null });
});

it("uses the configured assistant without commercial balances or settlement in unmetered mode", async () => {
  rpc.mockResolvedValue({ data: { commercialEnabled: false, decision: "reserved" } });
  expect(await (await GET(request("GET"))).json()).toEqual({ allowed: true, userId: user.id, allowances: null });
  const provider = vi.fn(async () => Response.json({ message: "OK" }));
  expect((await withAssistantAllowance(request(), "ai_reply", provider)).status).toBe(200);
  expect(provider).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalledWith("settle_assistant_allowance_v1", expect.anything());
});
