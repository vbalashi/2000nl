import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/accessPolicyServer", () => ({ getAccessPolicy: async () => ({ commercialEnabled: true }) }));
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedUserSupabase: auth, jsonNoStore: (data: unknown) => Response.json(data),
}));
const request = new Request("http://localhost/api/billing/mode");
import { GET } from "@/app/api/billing/mode/route";
afterEach(() => { vi.unstubAllEnvs(); });
describe("billing mode", () => {
  it.each([
    ["production", "true", "true", "live"],
    ["production", "false", "true", null],
    ["staging", "true", "true", "sandbox"],
    ["staging", "true", "false", null],
  ])("keeps the modes bound to deployment: %s %s %s", async (environment, live, sandbox, mode) => {
    vi.stubEnv("DEPLOYMENT_ENV", environment);
    vi.stubEnv("PADDLE_LIVE_FULFILLMENT_ENABLED", live);
    vi.stubEnv("PADDLE_SANDBOX_FULFILLMENT_ENABLED", sandbox);
    expect(await (await GET(request)).json()).toEqual({ mode });
  });
});

it("selects rehearsal only for the configured staging learner", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  vi.stubEnv("DEPLOYMENT_ENV", "staging");
  vi.stubEnv("PADDLE_SANDBOX_FULFILLMENT_ENABLED", "true");
  vi.stubEnv("PADDLE_REHEARSAL_ENABLED", "true");
  vi.stubEnv("PADDLE_REHEARSAL_FULFILLMENT_ENABLED", "true");
  vi.stubEnv("PADDLE_REHEARSAL_USER_ID", id);
  auth.mockResolvedValueOnce({ user: { id: "other" } }).mockResolvedValueOnce({ user: { id } });
  expect(await (await GET(request)).json()).toEqual({ mode: "sandbox" });
  expect(await (await GET(request)).json()).toEqual({ mode: "live" });
});

it("reports only public sign-in readiness and keeps paused or incomplete live checkout hidden", async () => {
  const guest = new Request("http://localhost/api/billing/mode?guest=1");
  const read = async () => (await GET(guest)).json();
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  vi.stubEnv("PADDLE_LIVE_FULFILLMENT_ENABLED", "true");
  vi.stubEnv("DILUM_SERVICE_TERMS_DIR", "test");
  vi.stubEnv("DILUM_SERVICE_TERMS_ENABLED", "true");
  vi.stubEnv("PADDLE_LIVE_CLIENT_TOKEN", "live_test");
  vi.stubEnv("PADDLE_LIVE_MONTHLY_PRICE_ID", "pri_" + "a".repeat(26));
  vi.stubEnv("PADDLE_LIVE_YEARLY_PRICE_ID", "pri_" + "b".repeat(26));
  vi.stubEnv("PADDLE_LIVE_API_KEY", "pdl_live_apikey_test");
  vi.stubEnv("PADDLE_LIVE_RECEIPT_KEY", "1".repeat(64));
  vi.stubEnv("PADDLE_LIVE_WEBHOOK_SECRET", "");
  expect(await read()).toEqual({ mode: null });
  vi.stubEnv("PADDLE_LIVE_WEBHOOK_SECRET", "pdl_ntfset_" + "x".repeat(24));
  expect(await read()).toEqual({ mode: "live" });
  vi.stubEnv("PADDLE_LIVE_FULFILLMENT_ENABLED", "false");
  expect(await read()).toEqual({ mode: null });
});
