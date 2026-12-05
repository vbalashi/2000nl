import { describe, expect, test, vi } from "vitest";
import { readProductAnalyticsConfig, runProductAnalyticsPass } from "@/lib/analytics/productAnalyticsServer";

const userId = "6113124a-fcc7-46fb-8dcd-1b556445ca63";
const claim = "008411d8-6ac6-49ae-92ec-46e2072e0328";
const env = {
  DEPLOYMENT_ENV: "staging",
  PRODUCT_ANALYTICS_ENABLED: "true",
  PRODUCT_ANALYTICS_POSTHOG_PROJECT_TOKEN: "phc_qa",
  PRODUCT_ANALYTICS_DISTINCT_ID_SECRET: "a-disposable-test-key-at-least-thirty-two-bytes",
  PRODUCT_ANALYTICS_STAGING_USER_IDS: userId,
};
const records = [
  { id: "c8059f79-a30c-4194-9f4d-ee15a61b550a", user_id: userId, event_name: "signup_completed", training_family: null },
  { id: "aacca258-b63e-4e00-aecc-3a4f859032f8", user_id: userId, event_name: "training_started", training_family: "idiom" },
].map(record => ({ ...record, occurred_at: "2026-12-05T13:00:00Z", attempts: 2 }));

describe("server product analytics", () => {
  test("requires explicit production settings and a synthetic staging audience", () => {
    expect(readProductAnalyticsConfig({})).toBeNull();
    expect(readProductAnalyticsConfig({ ...env, PRODUCT_ANALYTICS_ENABLED: "false" })).toBeNull();
    expect(readProductAnalyticsConfig({ ...env, PRODUCT_ANALYTICS_STAGING_USER_IDS: undefined })).toBeNull();
    expect(readProductAnalyticsConfig({ ...env, PRODUCT_ANALYTICS_STAGING_USER_IDS: "invalid" })).toBeNull();
    expect(readProductAnalyticsConfig({ ...env, DEPLOYMENT_ENV: "production" })).toBeNull();
    expect(readProductAnalyticsConfig({ ...env, DEPLOYMENT_ENV: "production", PRODUCT_ANALYTICS_STAGING_USER_IDS: undefined }))
      .toMatchObject({ environment: "production", stagingUserIds: null });
    expect(readProductAnalyticsConfig(env)).toMatchObject({ environment: "staging", stagingUserIds: [userId] });
  });

  test("prepares current eligibility, sends only pseudonymous bounded events, and settles receipts", async () => {
    const config = readProductAnalyticsConfig(env)!;
    const unauthorized = { ...records[0], id: claim, user_id: claim };
    const db = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: claim, error: null })
      .mockResolvedValueOnce({ data: [...records, unauthorized], error: null })
      .mockResolvedValueOnce({ data: null, error: null }) };
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      const item = JSON.parse(String(init.body)).batch[0];
      if (item.event === "training_started") return new Response(null, { status: 429, headers: { "Retry-After": "100" } });
      return Response.json({ results: { [item.uuid]: { result: "ok" } } });
    });
    expect(await runProductAnalyticsPass(config, db, send as typeof fetch)).toEqual({ accepted: 1, dropped: 0, retry: 2 });
    expect(db.rpc).toHaveBeenNthCalledWith(1, "claim_product_analytics_events_v1", {
      p_environment: "staging", p_staging_user_ids: [userId],
    });
    expect(db.rpc).toHaveBeenNthCalledWith(2, "prepare_product_analytics_delivery_v1", { p_claim: claim });
    expect(db.rpc).toHaveBeenNthCalledWith(3, "settle_product_analytics_events_v1", {
      p_claim: claim, p_accepted: [records[0].id], p_dropped: [], p_retry_after_seconds: 100,
    });
    expect(send).toHaveBeenCalledTimes(2);
    for (const [url, request] of send.mock.calls) {
      expect(url).toBe("https://eu.i.posthog.com/i/v1/analytics/events");
      expect(request.body).not.toContain(userId);
      expect(request.body).not.toContain(env.PRODUCT_ANALYTICS_DISTINCT_ID_SECRET);
      expect(request.headers).toMatchObject({ "PostHog-Attempt": "2" });
    }
    const items = send.mock.calls.map(([, request]) => JSON.parse(String(request.body)).batch[0]);
    expect(items[0].distinct_id).toBe(items[1].distinct_id);
    expect(items[0].uuid).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-7/);
    expect(items[0].options).toMatchObject({ process_person_profile: false });
    expect(items[1].properties).toEqual({ environment: "staging", synthetic: true, training_family: "idiom", $geoip_disable: true });
  });

  test("uses stable receipt identifiers on a later delivery attempt", async () => {
    const config = readProductAnalyticsConfig(env)!;
    const outcomes: Array<{ requestId: string | null; uuid: string; attempt: string | null }> = [];
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const item = JSON.parse(String(init.body)).batch[0];
      outcomes.push({ requestId: headers.get("PostHog-Request-Id"), uuid: item.uuid, attempt: headers.get("PostHog-Attempt") });
      return Response.json({ results: { [item.uuid]: { result: "warning" } } });
    });
    for (const attempts of [1, 2]) {
      const db = { rpc: vi.fn()
        .mockResolvedValueOnce({ data: claim, error: null })
        .mockResolvedValueOnce({ data: [{ ...records[0], attempts }], error: null })
        .mockResolvedValueOnce({ data: null, error: null }) };
      expect(await runProductAnalyticsPass(config, db, send as typeof fetch)).toEqual({ accepted: 1, dropped: 0, retry: 0 });
    }
    expect(outcomes[0]).toEqual({ ...outcomes[1], attempt: "1" });
    expect(outcomes[1].attempt).toBe("2");
  });
});
