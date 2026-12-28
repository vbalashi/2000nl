import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformPrincipal } from "@/lib/platform/serverSupabase";
import { chatFetch, measureDictionaryJob, measureModelRequest, textResult } from "@/lib/providers/textUsage";

const rpc = vi.fn();
const writer = () => ({ rpc }) as unknown as SupabaseClient;
const invoke = (connectedClientId: string | null, work: () => Promise<Response>) => {
  const who = { authKind: connectedClientId ? "connected_client" : "first_party", connectedClientId } as PlatformPrincipal;
  return measureModelRequest(who, "verified", "translate", work, writer);
};
const hit = async () => {
  textResult({ cached: true, status: "ready", text: "hidden" });
  return Response.json({ ok: true });
};
beforeEach(() => {
  vi.stubEnv("DEPLOYMENT_ENV","staging");
  vi.stubEnv("MODEL_USAGE_ENABLED","1");
  rpc.mockReset().mockReturnValue({ abortSignal: async () => ({ error: null }) });
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("one request without provider work, with no identity in operational logs", async () => {
  const response = await invoke("pontix_chrome", hit);
  expect(rpc).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledWith("record_model_usage_v1", expect.objectContaining({
    p_request:response.headers.get("X-Translation-Id"), p_account:"verified", p_client:"pontix_chrome",
    p_status:200, p_cached:true, p_pending:false, p_attempts:[],
  }));
  expect(JSON.stringify(rpc.mock.calls)).not.toContain("hidden");
  expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain("verified");
});

test("reversed responses stay with their own attempt and failed calls remain unknown", async () => {
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({usage:{prompt_tokens:2,completion_tokens:3}}))
    .mockResolvedValueOnce(Response.json({usage:{prompt_tokens:7,completion_tokens:12,completion_tokens_details:{reasoning_tokens:5}}}))
    .mockRejectedValueOnce(Error("private")));
  await invoke("audiofilms_server",async () => {
    const [a,b] = await Promise.all([chatFetch("https://example.invalid","one",{}),chatFetch("https://x.openai.azure.com","two",{})]);
    await b.json(); await a.json();
    await chatFetch("https://example.invalid","three",{}).catch(() => undefined);
    return Response.json({}, {status:502});
  });
  const event = rpc.mock.calls[0][1];
  expect(event.p_client).toBe("audiofilms_server");
  expect(event.p_attempts).toMatchObject([
    {model:"one",provider:"openai",inputTokens:2,outputTokens:3},
    {model:"two",provider:"azure_openai",inputTokens:7,outputTokens:12,reasoningTokens:5},
    {model:"three",provider:"openai"},
  ]);
  expect(event.p_attempts[2].inputTokens).toBeUndefined();
  expect(JSON.stringify(event)).not.toContain("private");
});
test("worker costs do not leak into a learner account", async () => {
  await Promise.all([invoke(null,hit),measureDictionaryJob(writer,async () => 1)]);
  expect(rpc.mock.calls.map(([,e])=>[e.p_client,e.p_account])).toEqual(expect.arrayContaining([
    ["2000nl","verified"],["dictionary_worker",null],
  ]));
});
test("storage errors are bounded and never repeat billable work", async () => {
  const warn=vi.spyOn(console,"warn").mockImplementation(()=>{});
  rpc.mockImplementation(()=>{throw Error("private");});
  const once=vi.fn(hit);
  expect((await invoke("unregistered",once)).status).toBe(200);
  expect(once).toHaveBeenCalledOnce();
  expect(rpc.mock.calls[0][1].p_client).toBe("other");
  expect(warn.mock.calls).toEqual([["model_usage_write_failed"]]);
});
test("production requires explicit opt-in for both server processes", async () => {
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  vi.stubEnv("MODEL_USAGE_ENABLED", undefined);
  await invoke(null, hit);
  await measureDictionaryJob(writer, async () => 1);
  expect(rpc).not.toHaveBeenCalled();
  vi.stubEnv("MODEL_USAGE_ENABLED", "1");
  await invoke(null, hit);
  await measureDictionaryJob(writer, async () => 1);
  expect(rpc.mock.calls.map(([, event]) => event.p_account)).toEqual(["verified", null]);
});
test.each([["production","0"],["staging","0"],["","1"],["preview","1"]])("refuses collection in %s with switch %s",async (environment,flag)=>{
  vi.stubEnv("DEPLOYMENT_ENV",environment);
  vi.stubEnv("MODEL_USAGE_ENABLED",flag);
  await invoke(null,hit);
  expect(rpc).not.toHaveBeenCalled();
});

test.each(["hit", "pending", "provider", "unknown"])("dictionary result %s", async cache => {
  const who = { authKind: "first_party" } as PlatformPrincipal;
  await measureModelRequest(who, "verified", "dictionary", async () =>
    new Response(null, {headers: {"X-Platform-Cache":cache}}), writer);
  expect(rpc.mock.calls[0][1]).toMatchObject({
    p_client:"2000nl",p_operation:"dictionary",p_pending:cache === "pending",
    p_cached:cache === "unknown" ? null : cache === "hit",p_attempts:[],
  });
});

test("interleaved clients cannot share attempts or account attribution", async () => {
  vi.stubGlobal("fetch",vi.fn(async () => Response.json({usage:{prompt_tokens:4,completion_tokens:3}})));
  const run = (client:string, account:string) => measureModelRequest(
    { authKind:"connected_client", connectedClientId:client } as PlatformPrincipal, account,
    "translate", async () => {
      await (await chatFetch("https://example.invalid",client,{})).json();
      return Response.json({});
    }, writer);
  await Promise.all([run("audiofilms_web","a"),run("pontix_chrome","p")]);
  expect(rpc).toHaveBeenCalledTimes(2);
  for (const [,event] of rpc.mock.calls) {
    expect(event.p_attempts).toHaveLength(1);
    expect(event.p_attempts[0].model).toBe(event.p_client);
    expect(event.p_account).toBe(event.p_client[0]);
  }
});

test("the server client posts the named SQL arguments using only verified identity", async () => {
  const { modelRequest } = await import("@/lib/providers/modelRequest");
  vi.stubEnv("SUPABASE_URL", "https://usage.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json(true));
  vi.stubGlobal("fetch", transport);
  const account = "00000000-0000-4000-8000-000000000001";
  const auth = {
    user: { id: account },
    principal: { authKind: "connected_client", connectedClientId: "audiofilms_chrome", userId: account },
  } as Parameters<typeof modelRequest>[0];
  const response = await modelRequest(auth, "translate", hit);
  expect(transport).toHaveBeenCalledOnce();
  const [url, init] = transport.mock.calls[0];
  expect(String(url)).toBe("https://usage.invalid/rest/v1/rpc/record_model_usage_v1");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual({
    p_request:response.headers.get("X-Translation-Id"), p_account:account, p_client:"audiofilms_chrome",
    p_operation:"translate", p_started:expect.any(String), p_duration:expect.any(Number), p_status:200,
    p_cached:true, p_pending:false, p_attempts:[],
  });
});
