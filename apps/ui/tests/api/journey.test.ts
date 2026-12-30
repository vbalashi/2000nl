// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { journeyTicket } from "@/lib/analytics/journeyServer";
import { POST as report } from "@/app/api/analytics/journey/route";
import { POST as answer } from "@/app/api/guest/[slug]/route";

const { pending, rpc } = vi.hoisted(() => ({
  pending: [] as (() => Promise<void>)[], rpc: vi.fn(),
}));
vi.mock("next/server", async original => ({
  ...await original<typeof import("next/server")>(),
  after: (task: () => Promise<void>) => pending.push(task),
}));
vi.mock("@/lib/accessPolicyServer", () => ({ getAccessPolicy: () => ({ guestsEnabled: true }) }));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getPlatformServiceSupabase: () => ({ supabase: { rpc } }),
  jsonNoStore: (data: unknown, status = 200) => NextResponse.json(data, { status }),
}));

const cookie = "nl_trial=" + "a".repeat(64);
const secret = "local-disposable-test-key-for-journey-tests";
const send = vi.fn(async (_url: string, init: RequestInit) => {
  const item = JSON.parse(String(init.body)).batch[0];
  return Response.json({ results: { [item.uuid]: { result: "ok" } } });
});
let ticket: string;
beforeEach(() => {
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  vi.stubEnv("PRODUCT_ANALYTICS_ENABLED", "true");
  vi.stubEnv("PRODUCT_ANALYTICS_STAGING_USER_IDS", undefined);
  vi.stubEnv("PRODUCT_ANALYTICS_POSTHOG_PROJECT_TOKEN", "phc_disposable");
  vi.stubEnv("PRODUCT_ANALYTICS_DISTINCT_ID_SECRET", secret);
  vi.stubEnv("APP_JOURNEY_ANALYTICS_ENABLED", "true");
  vi.stubGlobal("fetch", send);
  ticket = journeyTicket("collection")!;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  pending.length = 0;
  send.mockClear();
  rpc.mockReset();
});
function request(signal: string, overrides: Record<string, string> = {}, body?: string) {
  return new NextRequest("https://example.test/api/analytics/journey", {
    method: "POST", body,
    headers: {
      "x-journey-event": signal, "x-journey-ticket": ticket, cookie,
      "sec-fetch-site": "same-origin", "content-type": "application/json", ...overrides,
    },
  });
}
async function flush() {
  for (const task of pending.splice(0)) await task();
  return send.mock.calls.map(([,init]) => JSON.parse(String(init.body)).batch[0]);
}

test("requires both switches in production and rejects untrusted, cross-site, stale and private requests", async () => {
  for (const name of ["PRODUCT_ANALYTICS_ENABLED", "APP_JOURNEY_ANALYTICS_ENABLED"]) {
    vi.stubEnv(name, "false");
    expect(journeyTicket("home")).toBeUndefined();
    report(request("guest_opened"));
    vi.stubEnv(name, "true");
  }
  vi.stubEnv("DEPLOYMENT_ENV", "staging");
  vi.stubEnv("PRODUCT_ANALYTICS_STAGING_USER_IDS", "6113124a-fcc7-46fb-8dcd-1b556445ca63");
  expect(journeyTicket("collection")).toBeUndefined();
  report(request("guest_opened"));
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  vi.stubEnv("PRODUCT_ANALYTICS_STAGING_USER_IDS", undefined);
  const rejected: Record<string, string>[] = [{ "x-journey-ticket": ticket.replace("collection", "home") },
    { cookie: "" }, { "sec-fetch-site": "same-site" }, { "sec-gpc": "1" }, { dnt: "1" },
    { authorization: "private" }, { "content-length": "10" }, { "x-journey-ticket": journeyTicket("home")! }];
  for (const extra of rejected) {
    expect(report(request("guest_opened", extra)).status).toBe(204);
  }
  for (const value of ["guest_action:email", "guest_action:learn:text", "guest_card_accepted",
    "guest_opened:link", "app_opened:https://example.test", "premium_clicked:freeform"]) report(request(value));
  vi.useFakeTimers();
  vi.advanceTimersByTime(86_400_001);
  report(request("guest_opened"));
  expect(await flush()).toEqual([]);
});

test("keeps the trial pseudonym across collections, isolates document scopes and emits only fixed fields", async () => {
  report(request("app_opened:landing", {cookie: ""}));
  report(request("daily_limit_viewed:account", {cookie: ""}));
  report(request("guest_action:library", {referer:"https://example.test/private"}));
  ticket = journeyTicket("collection")!;
  report(request("guest_signin_completed"));
  report(request("guest_opened", {cookie: "nl_trial=" + "b".repeat(64)}));
  report(request("app_opened:other"));
  expect(send).not.toHaveBeenCalled();
  const items = await flush();
  expect(items).toHaveLength(6);
  expect(items[0].distinct_id).toBe(items[1].distinct_id);
  expect(items[2].distinct_id).toBe(items[3].distinct_id);
  expect(new Set(items.map(item => item.distinct_id)).size).toBe(4);
  expect(items[2].properties).toEqual({ environment: "production", entry: "collection",
    action: "library", $geoip_disable: true });
  for (const value of ["a".repeat(64), ticket, secret, "private"]) expect(JSON.stringify(items)).not.toContain(value);
  expect(items.every(item => !item.options.process_person_profile)).toBe(true);
});

test("only successful guest writes report the real step and limit, including a non-default cap", async () => {
  const post = () => answer(request("guest_action:learn", {}, JSON.stringify({
    step: 7, rating: 0, cardId: "00000000-0000-0000-0000-000000000000",
  })), { params: Promise.resolve({slug:"sample"}) });
  rpc.mockResolvedValueOnce({data:{error:"stale_step"}}).mockResolvedValueOnce({error:true})
    .mockResolvedValueOnce({data:{completed:7, allowance:{remaining:0}, title:"private"}});
  expect((await post()).status).toBe(409);
  expect((await post()).status).toBe(401);
  expect((await post()).status).toBe(200);
  expect(await flush()).toMatchObject([{event:"guest_card_accepted",properties:{step:7,reached_limit:"yes"}}]);
  expect(JSON.stringify(send.mock.calls)).not.toContain("private");
});

test("caps a burst per ticket and leaves card access independent", () => {
  for (let i=0; i<130; i++) report(request("guest_action:learn"));
  expect(pending).toHaveLength(120);
  expect(send).not.toHaveBeenCalled();
});

test("entry vitals only forward bounded numbers and fixed dimensions for the document", async () => {
  for (const raw of ["CLS:narrow:0", "LCP:wide:1234", "INP:narrow:48", "CLS:wide:27", "FCP:wide:107", "TTFB:wide:90"]) {
    report(request("app_web_vital:" + raw, { cookie: "" }));
  }
  const events = await flush();
  expect(events).toHaveLength(6);
  expect(events.map(e => e.properties.value)).toEqual([0, 1234, 48, 0.027, 107, 90]);
  expect(events[1].properties).toEqual({ entry: "collection", metric: "LCP", viewport: "wide",
    environment: "production", value: 1234, app_version: expect.any(String), $geoip_disable: true });
  expect(new Set(events.map(e => e.distinct_id)).size).toBe(1);
  expect(events.every(e => e.event === "app_web_vital" && !e.options.process_person_profile)).toBe(true);
  for (const value of [ticket, "private", secret, "https://"]) expect(JSON.stringify(events)).not.toContain(value);
});

test("rejects malformed, arbitrary, disabled and cross-site vital reports", () => {
  for (const value of ["LCP:wide:001", "CLS:wide:-1", "INP:narrow:1.5", "LCP:wide:Infinity",
    "CLS:narrow:10001", "LCP:wide:300001", "FCP:wide:1:extra", "text:wide:2", "INP:private:18", "LCP:wide:"]) {
    report(request("app_web_vital:" + value));
  }
  const signal = "app_web_vital:INP:wide:32";
  const rejected: Record<string, string>[] = [{ "x-journey-ticket": "fake" }, { "sec-fetch-site": "cross-site" },
    { "sec-gpc": "1" }, { dnt: "1" }, { "content-length": "1" }];
  for (const extra of rejected) {
    report(request(signal, extra));
  }
  vi.stubEnv("APP_JOURNEY_ANALYTICS_ENABLED", "false");
  report(request(signal));
  expect(pending).toHaveLength(0);
});
