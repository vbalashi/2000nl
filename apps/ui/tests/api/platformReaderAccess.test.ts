import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, OPTIONS } from "@/app/api/platform/v1/reader-access/route";
import { POST as text } from "@/app/api/platform/v1/text-translation/route";
import { POST as legacy } from "@/app/api/platform/text-translation/route";
import { POST as lookup } from "@/app/api/platform/v1/text-translation/lookup/route";
import { POST as createArticle } from "@/app/api/platform/v1/user-dictionary/generated-entry/draft/route";
import { POST as legacyArticle } from "@/app/api/platform/user-dictionary/generated-entry/draft/route";
import { POST as draft } from "@/app/api/platform/v1/translation/route";

const { auth, rpc } = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/platform/serverSupabase", async () => ({
  ...(await vi.importActual<typeof import("@/lib/platform/serverSupabase")>("@/lib/platform/serverSupabase")),
  getAuthenticatedSupabase: auth,
  getPlatformServiceSupabase: () => ({ supabase: { rpc } }),
}));

const principal = {
  authKind: "connected_client", connectedClientId: "pontix_chrome",
  scopes: new Set(["platform:read", "platform:write"]),
};
const connect = (patch = {}) => auth.mockResolvedValue({ user: { id: "reader" }, principal: { ...principal, ...patch } });
const origin = "chrome-extension://example";
const request = (body?: unknown) => new NextRequest("https://example.test/api/platform/v1/reader-access", {
  headers: { origin }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
});
const free = { premium: false, manualUntil: null, aiRepliesRemaining: 3, dictationsRemaining: 10 };
const plain = { purpose: "pontix-phrase", text: "de deur", targetLanguageCode: "ru" };
const structured = { ...plain, format: "reader-v1", targets: ["ru"], start: 0, contextText: "de deur" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PLATFORM_API_ALLOWED_ORIGINS", origin);
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  vi.stubEnv("PADDLE_SANDBOX_FULFILLMENT_ENABLED", "true");
  connect();
  rpc.mockResolvedValue({ data: free, error: null });
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test("only Reader clients with both current scopes may check access", async () => {
  expect(OPTIONS(request()).headers.get("access-control-allow-methods")).toContain("GET");
  auth.mockResolvedValueOnce(Response.json({ error: "invalid_bearer_token" }, { status: 401 }));
  expect((await GET(request())).status).toBe(401);
  for (const patch of [
    { authKind: "first_party" }, { connectedClientId: "audiofilms_server" },
    { scopes: new Set(["platform:read"]) }, { scopes: new Set(["platform:write"]) },
  ]) {
    connect(patch);
    expect((await GET(request())).status).toBe(403);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test.each([
  [free, true, "premium_required", "allowed", 3],
  [{ ...free, aiRepliesRemaining: 0 }, true, "premium_required", "allowance_exhausted", 0],
  [{ ...free, premium: true, aiRepliesRemaining: 0 }, true, "allowed", "allowed", null],
  [{ ...free, premium: true, manualUntil: "2030-01-01T00:00:00Z" }, true, "allowed", "allowed", null],
  [{ commercialEnabled: false }, false, "allowed", "allowed", null],
] as const)("projects only the capabilities for snapshot %o", async (data, commercialEnabled, contextTranslation, readerDiscussion, aiRepliesRemaining) => {
  rpc.mockResolvedValue({ data, error: null });
  const result = await GET(request());
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(result.headers.get("access-control-allow-origin")).toBe(origin);
  expect(await result.json()).toEqual({ commercialEnabled, contextTranslation, readerDiscussion, aiRepliesRemaining, alignmentWordLimit: 60 });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("read_assistant_allowances_v1", { p_user: "reader", p_allow_sandbox: false });
});

test("only the trusted staging setting enables sandbox access", async () => {
  vi.stubEnv("DEPLOYMENT_ENV", "staging");
  connect({ connectedClientId: "pontix_chrome_reader_test" });
  expect((await GET(request())).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("read_assistant_allowances_v1", { p_user: "reader", p_allow_sandbox: true });
});

test("free replies cannot pay for Reader or arbitrary Pontix drafts", async () => {
  for (const connectedClientId of ["pontix_chrome", "pontix_chrome_reader_test", null]) {
    connect({ connectedClientId, authKind: connectedClientId ? "connected_client" : "first_party" });
    for (const action of [text, legacy]) {
      for (const payload of [plain, structured]) {
        const response = await action(request(payload));
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: "premium_required" });
        expect(response.headers.get("access-control-allow-origin")).toBe(origin);
        expect(response.headers.get("access-control-expose-headers")).toContain("X-Translation-Id");
        expect(response.headers.get("x-translation-id")).toMatch(/^[a-f0-9-]{36}$/);
      }
    }
    if (connectedClientId) {
      const response = await draft(request({ targetLang: "ru", item: { entry: { headword: "de deur" } } }));
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "premium_required" });
    }
  }
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(Array(14).fill("read_assistant_allowances_v1"));
});

test("a connected client cannot swap products by changing or omitting the purpose", async () => {
  for (const purpose of [undefined, "youtube-phrase-practice", "youtube-span-translation", "manual-dictionary-card"]) {
    for (const action of [text, lookup]) {
      expect((await action(request({ ...plain, purpose }))).status).toBe(403);
    }
  }
  connect({ connectedClientId: "audiofilms_web" });
  expect((await text(request(plain))).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test("RPC errors and incomplete snapshots fail closed before work", async () => {
  for (const action of [GET, text]) {
    rpc.mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: { commercialEnabled: false }, error: {} })
      .mockResolvedValueOnce({ data: { premium: true } });
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await action(request(structured));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "access_unavailable" });
    }
  }
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(Array(6).fill("read_assistant_allowances_v1"));
});

const article = { clickedForm: "deur", languageCode: "nl", contextText: "De deur staat open." };
function articleProvider() {
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  vi.stubEnv("OPENAI_API_URL", "https://example.invalid");
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "");
  const provider = vi.fn(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ definition: "Een beweegbare afsluiting." }) } }],
  }));
  vi.stubGlobal("fetch", provider);
  return provider;
}

test.each(["pontix_chrome", "pontix_chrome_reader_test"])("checks %s before either AI article route calls the provider", async connectedClientId => {
  const provider = articleProvider();
  connect({ connectedClientId });
  for (const action of [createArticle, legacyArticle]) {
    const denied = await action(request(article));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "premium_required" });
    expect(denied.headers.get("access-control-allow-origin")).toBe(origin);
    rpc.mockRejectedValueOnce(new Error("offline"));
    const failed = await action(request(article));
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "access_unavailable" });
  }
  expect(provider).not.toHaveBeenCalled();
  for (const data of [{ ...free, premium: true }, { commercialEnabled: false }]) {
    rpc.mockResolvedValueOnce({ data });
    expect((await createArticle(request(article))).status).toBe(200);
  }
  expect(provider).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(Array(6).fill("read_assistant_allowances_v1"));
});

test("creating a dictionary article keeps existing first-party and AudioFilms permissions", async () => {
  const provider = articleProvider();
  vi.stubEnv("AUDIOFILMS_TRANSLATION_ACCESS_ENABLED", "1");
  for (const patch of [{ authKind: "first_party", connectedClientId: null }, { connectedClientId: "audiofilms_server" }]) {
    connect(patch);
    expect((await createArticle(request(article))).status).toBe(200);
  }
  expect(provider).toHaveBeenCalledTimes(2);
  expect(rpc).not.toHaveBeenCalled();
});

test("the verified account selects the limit at discovery and enforcement, before provider work", async () => {
  vi.stubEnv("PONTIX_ALIGNMENT_CONFIG", JSON.stringify({ default: 25, accounts: { reader: 100 } }));
  const words = (count: number) => {
    const input = Array(count).fill("a").join(" ");
    return request({ ...structured, text: input, contextText: input });
  };
  expect((await (await GET(request())).json()).alignmentWordLimit).toBe(100);
  expect((await text(words(100))).status).toBe(403); // Valid selection still requires Premium.
  expect((await (await text(words(101))).json()).error).toBe("reader_alignment_limit");
  auth.mockResolvedValue({ user: { id: "another" }, principal });
  expect((await (await GET(request())).json()).alignmentWordLimit).toBe(25);
  expect((await (await text(words(26))).json()).error).toBe("reader_alignment_limit");
  expect((await text(request({ ...structured, alignmentWordLimit: 100 }))).status).toBe(400);
  vi.stubEnv("PONTIX_ALIGNMENT_CONFIG", '{"default":101}');
  expect((await (await GET(request())).json()).alignmentWordLimit).toBe(60);
  expect((await text(words(60))).status).toBe(403);
  expect((await text(words(61))).status).toBe(400);
});

test("an operator can change the account limit without restarting the server", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "reader-limit-"));
  const file = join(dir, "limits.json");
  try {
    vi.stubEnv("PONTIX_ALIGNMENT_WORDS", "25");
    vi.stubEnv("PONTIX_ALIGNMENT_CONFIG_FILE", file);
    await writeFile(file, '{"accounts":{"reader":100}}');
    expect((await (await GET(request())).json()).alignmentWordLimit).toBe(100);
    await writeFile(file, '{"accounts":{"reader":60}}');
    expect((await (await GET(request())).json()).alignmentWordLimit).toBe(60);
    await writeFile(file, 'invalid');
    expect((await (await GET(request())).json()).alignmentWordLimit).toBe(25);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
