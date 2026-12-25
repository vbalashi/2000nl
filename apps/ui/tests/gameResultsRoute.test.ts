import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { freshProgress } from "@/app/games/progress";

const { auth, rpc, catalog } = vi.hoisted(() => ({auth: vi.fn(), rpc: vi.fn(), catalog: vi.fn()}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: auth,
  jsonNoStore: (body: unknown, status = 200) =>
    Response.json(body, {status, headers: {"cache-control": "no-store"}}),
}));
vi.mock("@/app/games/server", async importOriginal => ({
  ...await importOriginal<typeof import("@/app/games/server")>(),
  gameCatalog: catalog,
}));

import { GET, POST } from "@/app/games/results/route";

const url = "http://localhost/games/results";
const attempt = {attemptId: "74376524-6086-41f2-b085-9ae18110bce0", questionId: "q", result: "miss"};
const submit = (body: unknown) => POST(new NextRequest(url, {method: "POST", body: JSON.stringify(body)}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORD_GAMES_DIR", "test");
  auth.mockResolvedValue({supabase: {rpc}, principal: {authKind: "first_party"}});
  rpc.mockReturnValue({abortSignal: async () => ({data: freshProgress(), error: null})});
  catalog.mockResolvedValue({items: {q: {key: "server-key"}}});
});
afterEach(() => {vi.unstubAllEnvs();});

test("unconfigured runtimes do not expose storage", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("WORD_GAMES_DIR", "");
  expect((await submit(attempt)).status).toBe(404);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORD_GAMES_DIR", "");
  expect((await GET(new NextRequest(url))).status).toBe(404);
  expect(auth).not.toHaveBeenCalled();
});
test("reject anonymous and connected-client access", async () => {
  auth.mockResolvedValueOnce(new Response(null, {status: 401}));
  expect((await GET(new NextRequest(url))).status).toBe(401);
  auth.mockResolvedValueOnce({principal: {authKind: "connected_client"}});
  expect((await submit(attempt)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});
test("only the current session and known question keys are accepted", async () => {
  for (const change of [{userId: "other"}, {answer: "text"}, {key: "wrong"}, {questionId: "constructor"},
    {questionId: "missing"}, {attemptId: "invalid"}, {result: "failed"}]) {
    expect((await submit({...attempt, ...change})).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
  const saved = await submit(attempt);
  expect(saved.status).toBe(200);
  expect(saved.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("word_games_answer_v1", {
    p_attempt_id: attempt.attemptId, p_question_id: "q", p_result: "miss", p_skill_key: "server-key",
  });
});
test("distinguish a real empty account from a missing response or a reused attempt ID", async () => {
  expect(await (await GET(new NextRequest(url))).json()).toEqual(freshProgress());
  rpc.mockReturnValueOnce({abortSignal: async () => ({data: null})});
  expect((await GET(new NextRequest(url))).status).toBe(503);
  rpc.mockReturnValueOnce({abortSignal: async () => ({error: {code: "PT409"}})});
  expect((await submit(attempt)).status).toBe(409);
});

test("the compact picker uses the current account and ignores client supplied scope", async () => {
  const { GET: words } = await import("@/app/games/words/route");
  const request = new NextRequest("http://localhost/games/words?user=someone");
  rpc.mockReturnValueOnce({abortSignal: async () => ({data: [], error: null})});
  const result = await words(request);
  expect(await result.json()).toEqual([]);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("word_games_library_v1");
  expect((await words(request)).status).toBe(503);
  auth.mockResolvedValueOnce({principal: {authKind: "connected_client"}});
  expect((await words(request)).status).toBe(403);
});

test("reports a separate game cap without retrying an already rejected answer", async () => {
  rpc.mockReturnValueOnce({abortSignal: async () => ({error:{code:"PT429"}})});
  const response = await submit(attempt);
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({error:"daily_game_limit_reached"});
  expect(rpc).toHaveBeenCalledTimes(1);
});
