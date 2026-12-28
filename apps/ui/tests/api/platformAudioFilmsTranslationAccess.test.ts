import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/platform/v1/translation-access/route";
import { POST as article } from "@/app/api/platform/v1/translation/route";
import { POST as text } from "@/app/api/platform/v1/text-translation/route";
import { POST as legacy } from "@/app/api/platform/text-translation/route";
import { POST as lookup } from "@/app/api/platform/v1/text-translation/lookup/route";

const { auth, rpc, read, translate } = vi.hoisted(() => ({
  auth: vi.fn(), rpc: vi.fn(), read: vi.fn(), translate: vi.fn(),
}));
vi.mock("@/lib/platform/serverSupabase", async () => ({
  ...(await vi.importActual<typeof import("@/lib/platform/serverSupabase")>("@/lib/platform/serverSupabase")),
  getAuthenticatedSupabase: auth,
  getPlatformServiceSupabase: () => ({ supabase: { rpc } }),
}));
vi.mock("@/lib/translation/safeTextTranslation", () => ({
  TEXT_TRANSLATION_POLICY_VERSION: "test", readTextTranslation: read, safeTextTranslation: translate,
}));

const clients = ["audiofilms_server", "audiofilms_web"];
const flag = "AUDIOFILMS_TRANSLATION_ACCESS_ENABLED";
const origin = "https://example.test";
const request = (body?: unknown) => new NextRequest(origin + "/?accountId=other", {
  headers: { origin }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
});
const connect = (connectedClientId: string, patch = {}) => auth.mockResolvedValue({
  user: { id: "viewer" }, principal: {
    authKind: "connected_client", connectedClientId, scopes: new Set(["platform:read", "platform:write"]), ...patch,
  },
});
const caption = { purpose: "youtube-phrase-practice", alignment: "caption-v1", text: "de deur", targetLanguageCode: "ru" };
const free = { premium: false, manualUntil: null, aiRepliesRemaining: 3, dictationsRemaining: 10 };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv(flag, undefined);
  vi.stubEnv("PLATFORM_API_ALLOWED_ORIGINS", origin);
  connect(clients[0]);
  rpc.mockResolvedValue({ data: free, error: null });
  read.mockResolvedValue({ translatedText: "дверь" });
  translate.mockResolvedValue({ status: "ready", cached: true, result: { translations: ["дверь"], literalTranslations: [] } });
});
afterEach(() => { vi.unstubAllEnvs(); });

test.each(["0", "true", "false", " 1", "1 ", "01", ""])("keeps rollout disabled for %j", async value => {
  vi.stubEnv(flag, value);
  expect(await (await GET(request())).json()).toEqual({
    commercialEnabled: false, contextTranslation: "allowed", accountId: "viewer",
  });
  for (const action of [lookup, text]) expect((await action(request(caption))).status).toBe(200);
  expect(rpc).not.toHaveBeenCalled();
});

test.each(clients)("keeps %s open by default and enforces the same account on rollout", async client => {
  connect(client);
  const open = await GET(request());
  expect(open.headers.get("cache-control")).toBe("no-store");
  expect(open.headers.get("access-control-allow-origin")).toBe(origin);
  expect(await open.json()).toEqual({ commercialEnabled: false, contextTranslation: "allowed", accountId: "viewer" });
  for (const action of [lookup, text]) expect((await action(request(caption))).status).toBe(200);
  expect(rpc).not.toHaveBeenCalled();

  vi.stubEnv(flag, "1");
  expect(await (await GET(request())).json()).toEqual({
    commercialEnabled: true, contextTranslation: "premium_required", accountId: "viewer",
  });
  for (const action of [lookup, text, legacy]) {
    for (const input of [
      caption, { ...caption, purpose: undefined }, { ...caption, purpose: "manual-dictionary-card" },
      { ...caption, purpose: "youtube-span-translation", contextText: "de deur valt dicht" },
    ]) {
      const denied = await action(request(input));
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "premium_required" });
    }
  }
  const draft = await article(request({ targetLang: "ru", item: { entry: { headword: "deur" } } }));
  expect(draft.status).toBe(403);
  expect(await draft.json()).toEqual({ error: "premium_required" });
  expect(read).toHaveBeenCalledOnce();
  expect(translate).toHaveBeenCalledOnce();
  for (const [name, args] of rpc.mock.calls) {
    expect(name).toBe("read_assistant_allowances_v1");
    expect(args.p_user).toBe("viewer");
  }
});

test.each([
  [{ commercialEnabled: false }, false],
  [{ ...free, premium: true, manualUntil: "2030-01-01T00:00:00Z" }, true],
] as const)("returns only AudioFilms fields and checks again after downgrade", async (data, commercialEnabled) => {
  vi.stubEnv(flag, "1");
  rpc.mockResolvedValue({ data });
  expect(await (await GET(request())).json()).toEqual({ commercialEnabled, contextTranslation: "allowed", accountId: "viewer" });
  for (const action of [text, lookup]) expect((await action(request(caption))).status).toBe(200);
  rpc.mockResolvedValue({ data: free });
  for (const action of [text, lookup]) expect((await action(request(caption))).status).toBe(403);
  expect(read).toHaveBeenCalledOnce();
  expect(translate).toHaveBeenCalledOnce();
});

test("no rollout mode allows a foreign client or partial grant to read account status", async () => {
  for (const mode of ["1", "0"]) {
    vi.stubEnv(flag, mode);
    auth.mockResolvedValueOnce(Response.json({ error: "invalid_bearer_token" }, { status: 401 }));
    expect((await GET(request())).status).toBe(401);
    for (const patch of [
      { authKind: "first_party" }, { connectedClientId: "pontix_chrome" }, { connectedClientId: "audiofilms_unknown" },
      { scopes: new Set(["platform:read"]) }, { scopes: new Set(["platform:write"]) },
    ]) {
      connect(clients[0], patch);
      expect((await GET(request())).status).toBe(403);
    }
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("an unresolved policy fails closed for both translation and cache reads", async () => {
  vi.stubEnv(flag, "1");
  rpc.mockResolvedValue({ error: {}, data: null });
  for (const response of [await GET(request()), await text(request(caption)), await lookup(request(caption))]) {
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "access_unavailable" });
  }
  expect(read).not.toHaveBeenCalled();
  expect(translate).not.toHaveBeenCalled();
});

test("first-party YouTube profiles share the access check including the implicit purpose", async () => {
  connect("", { authKind: "first_party", connectedClientId: null });
  expect((await lookup(request(caption))).status).toBe(200);
  expect(rpc).not.toHaveBeenCalled();
  vi.stubEnv(flag, "1");
  for (const purpose of [undefined, "youtube-phrase-practice", "youtube-recall", "youtube-span-translation"]) {
    for (const action of [lookup, text, legacy]) {
      const denied = await action(request({ ...caption, purpose, alignment: undefined }));
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "premium_required" });
    }
  }
  expect(read).toHaveBeenCalledOnce();
  expect(translate).not.toHaveBeenCalled();
});

test("first-party dictionary translations and unrelated clients retain existing access", async () => {
  vi.stubEnv(flag, "1");
  connect("", { authKind: "first_party", connectedClientId: null });
  for (const purpose of ["manual-dictionary-card", "dictionary-headword", "dictionary-meaning"]) {
    for (const action of [lookup, text]) {
      expect((await action(request({ ...caption, purpose, alignment: undefined }))).status).toBe(200);
    }
  }
  expect((await article(request({ targetLang: "ru", item: { entry: { headword: "deur" } } }))).status).toBe(200);
  connect("another_client");
  for (const action of [lookup, text]) expect((await action(request(caption))).status).toBe(200);
  expect(rpc).not.toHaveBeenCalled();
});
