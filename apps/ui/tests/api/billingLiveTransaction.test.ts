import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const getAccessPolicy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accessPolicyServer", () => ({ getAccessPolicy }));
const auth = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
const routeRpc = vi.hoisted(() => vi.fn());
const accessRpc = vi.hoisted(() => vi.fn());
const termsEnabled = vi.hoisted(() => vi.fn());
const accepted = vi.hoisted(() => vi.fn());
vi.mock("@/lib/legal/managedTerms", () => ({ managedTermsEnabled: termsEnabled }));
vi.mock("@/lib/legal/serviceTerms", () => ({ hasAcceptedTerms: accepted }));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedUserSupabase: auth,
  getPlatformServiceSupabase: () => ({ supabase: { rpc: (name: string, ...args: unknown[]) => name === "read_paddle_checkout_route_v1" ? routeRpc() : rpc(name, ...args) } }),
  jsonNoStore: (payload: unknown, status = 200) => Response.json(payload, { status }),
}));
import { GET as getCatalog } from "@/app/api/billing/live/route";
import { POST } from "@/app/api/billing/live/transaction/route";
const liveClaim = "claim_enabled_paddle_live_checkout_v2";
const month = "pri_" + "a".repeat(26);
const year = "pri_" + "b".repeat(26);
const txn = "txn_" + "t".repeat(26);
const api = vi.fn();
const request = (body: object) => new Request("http://localhost/api/billing/live/transaction", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
beforeEach(() => {
  getAccessPolicy.mockReset().mockResolvedValue({ commercialEnabled: true });
  auth.mockReset().mockResolvedValue({ user: { id: crypto.randomUUID() }, supabase: { rpc: accessRpc } });
  accessRpc.mockReset().mockResolvedValue({ data: { active: false }, error: null });
  routeRpc.mockReset().mockResolvedValue({ data: "app", error: null });
  termsEnabled.mockReset().mockReturnValue(true);
  accepted.mockReset().mockReturnValue(true);
  rpc.mockReset().mockImplementation(async (name: string) => (name === liveClaim || name === "claim_paddle_live_checkout_v2")
    ? { data: { status: "claimed" }, error: null } : { error: null });
  api.mockReset();
  vi.stubGlobal("fetch", api);
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  vi.stubEnv("PADDLE_LIVE_FULFILLMENT_ENABLED", "true");
  vi.stubEnv("PADDLE_LIVE_WEBHOOK_SECRET", "pdl_ntfset_" + "s".repeat(30));
  vi.stubEnv("PADDLE_LIVE_CLIENT_TOKEN", "live_fixture");
  vi.stubEnv("PADDLE_LIVE_MONTHLY_PRICE_ID", month);
  vi.stubEnv("PADDLE_LIVE_YEARLY_PRICE_ID", year);
  vi.stubEnv("PADDLE_LIVE_API_KEY", "pdl_live_apikey_fixture");
  vi.stubEnv("PADDLE_LIVE_RECEIPT_KEY", "ab".repeat(32));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("live checkout binding", () => {
  it("denies new checkout with commerce off or unavailable, even when credentials are configured", async () => {
    getAccessPolicy.mockResolvedValueOnce({ commercialEnabled: false }).mockRejectedValueOnce(new Error("policy unavailable"));
    expect((await POST(request({ plan: "month" }))).status).toBe(404);
    expect((await POST(request({ plan: "month" }))).status).toBe(404);
    expect(api).not.toHaveBeenCalled();
  });
  it("sends the rehearsal checkout only to Paddle Sandbox and limits it to the staging QA learner", async () => {
    const qaUser = crypto.randomUUID();
    vi.stubEnv("DEPLOYMENT_ENV", "staging");
    vi.stubEnv("PADDLE_REHEARSAL_ENABLED", "true");
    vi.stubEnv("PADDLE_REHEARSAL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("PADDLE_REHEARSAL_FULFILLMENT_ENABLED", "true");
    vi.stubEnv("PADDLE_REHEARSAL_USER_ID", qaUser);
    vi.stubEnv("PADDLE_REHEARSAL_MONTHLY_PRICE_ID", month);
    vi.stubEnv("PADDLE_REHEARSAL_YEARLY_PRICE_ID", year);
    vi.stubEnv("PADDLE_REHEARSAL_RECEIPT_KEY", "cd".repeat(32));
    vi.stubEnv("PADDLE_REHEARSAL_WEBHOOK_SECRET", "pdl_ntfset_" + "r".repeat(30));
    vi.stubEnv("PADDLE_SANDBOX_CLIENT_TOKEN", "test_fixture");
    vi.stubEnv("PADDLE_SANDBOX_API_KEY", "pdl_sdbx_apikey_fixture");
    expect((await POST(request({ plan: "month" }))).status).toBe(404);
    expect(api).not.toHaveBeenCalled();
    auth.mockResolvedValue({ user: { id: qaUser }, supabase: { rpc: accessRpc } });
    const catalog = await getCatalog(new Request("http://localhost/api/billing/live"));
    expect(catalog.status).toBe(200);
    expect(await catalog.json()).toMatchObject({ checkoutReady: true, sandbox: true });
    expect(rpc).not.toHaveBeenCalled();
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft" } }));
    expect((await POST(request({ plan: "month" }))).status).toBe(201);
    expect(api.mock.calls[0][0]).toBe("https://sandbox-api.paddle.com/transactions");
    expect(rpc).toHaveBeenCalledWith("claim_paddle_live_checkout_v2", expect.objectContaining({ p_user: qaUser }));
    expect(rpc).not.toHaveBeenCalledWith(liveClaim, expect.anything());
    vi.stubEnv("PADDLE_SANDBOX_API_KEY", "pdl_live_apikey_fixture");
    expect((await POST(request({ plan: "month" }))).status).toBe(404);
    expect(api).toHaveBeenCalledTimes(1);
  });
  it("reads the purchase switch for the signed-in account on every catalog request", async () => {
    const userId = crypto.randomUUID();
    auth.mockResolvedValue({ user: { id: userId }, supabase: { rpc: accessRpc } });
    const catalogRequest = () => new Request("http://localhost/api/billing/live");
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await getCatalog(catalogRequest())).status).toBe(404);
    rpc.mockResolvedValueOnce({ data: true, error: null });
    const open = await getCatalog(catalogRequest());
    expect(open.status).toBe(200);
    expect(await open.json()).toMatchObject({ checkoutReady: true, prices: { month, year } });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    expect((await getCatalog(catalogRequest())).status).toBe(503);
    expect(rpc).toHaveBeenNthCalledWith(2, "read_paddle_live_checkout_enabled_v1", { p_user: userId });
    expect(api).not.toHaveBeenCalled();
  });
  it("refuses a purchase after the switch closes even if a catalog was already loaded", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null });
    expect((await getCatalog(new Request("http://localhost/api/billing/live"))).status).toBe(200);
    rpc.mockResolvedValueOnce({ data: { status: "disabled" }, error: null });
    expect((await POST(request({ plan: "month" }))).status).toBe(404);
    expect(api).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith("bind_paddle_live_checkout", expect.anything());
  });
  it("refuses a purchase when the guarded claim RPC is unavailable", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    expect((await POST(request({ plan: "year" }))).status).toBe(503);
    expect(api).not.toHaveBeenCalled();
  });
  it("never creates a live transaction without webhook fulfillment", async () => {
    vi.stubEnv("PADDLE_LIVE_FULFILLMENT_ENABLED", "false");
    expect((await POST(request({ plan: "month" }))).status).toBe(503);
    expect(api).not.toHaveBeenCalled();
  });
  it("requires an enabled managed terms gate and accepted terms", async () => {
    termsEnabled.mockReturnValueOnce(false);
    expect((await POST(request({ plan: "month" }))).status).toBe(503);
    accepted.mockReturnValueOnce(false);
    expect((await POST(request({ plan: "month" }))).status).toBe(403);
    expect(api).not.toHaveBeenCalled();
  });
  it("persists ownership of the configured price before returning", async () => {
    const userId = "00000000-0000-4000-8000-000000000301";
    auth.mockResolvedValue({ user: { id: userId }, supabase: { rpc: accessRpc } });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft" } }));
    expect((await POST(request({ plan: "month" }))).status).toBe(201);
    expect(api.mock.calls[0][0]).toBe("https://api.paddle.com/transactions");
    const payload = JSON.parse(api.mock.calls[0][1].body);
    expect(payload).toEqual({ items: [{ price_id: month, quantity: 1 }], collection_mode: "automatic", custom_data: { checkout_claim: expect.any(String) } });
    expect(rpc).toHaveBeenCalledWith(liveClaim, expect.objectContaining({ p_user: userId, p_canceled_subscription: null }));
    expect(rpc).toHaveBeenCalledWith("bind_paddle_live_checkout", {
      p_transaction: txn, p_user: userId, p_claim: payload.custom_data.checkout_claim,
    });
  });
  it("returns only the configured website link and keeps that route on a later resume", async () => {
    vi.stubEnv("PADDLE_LIVE_WEBSITE_CHECKOUT_URL", "https://dilum.io/checkout/");
    const url = "https://dilum.io/checkout/?_ptxn=" + txn;
    routeRpc.mockResolvedValueOnce({ data: "website" });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft", checkout: { url } } }));
    expect(await (await POST(request({ plan: "month" }))).json()).toMatchObject({ transactionId: txn, url });
    expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({
      checkout: { url: "https://dilum.io/checkout/" }, custom_data: { checkout_route: "website" },
    });

    vi.spyOn(Date, "now").mockReturnValueOnce(Date.now() + 3001);
    rpc.mockResolvedValue({ data: { status: "resume", transactionId: txn, priceId: month }, error: null });
    api.mockResolvedValueOnce(Response.json({ data: {
      id: txn, status: "draft", collection_mode: "automatic", items: [{ price: { id: month }, quantity: 1 }],
      custom_data: { checkout_route: "website" }, checkout: { url },
    } }));
    expect(await (await POST(request({ plan: "month" }))).json()).toMatchObject({ transactionId: txn, url });
  });

  it("rejects a missing external destination before claiming or contacting Paddle", async () => {
    routeRpc.mockResolvedValueOnce({ data: "website" });
    vi.stubEnv("PADDLE_LIVE_WEBSITE_CHECKOUT_URL", "https://untrusted.example/checkout/");
    expect((await POST(request({ plan: "month" }))).status).toBe(503);
    expect(api).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith(liveClaim, expect.anything());
  });

  it("does not return a transaction if its ownership cannot be persisted", async () => {
    rpc.mockImplementation(async (name: string) => name === liveClaim
      ? { data: { status: "claimed" }, error: null } : { error: { message: "private" } });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft" } }));
    const result = await POST(request({ plan: "year" }));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "live_fulfillment_unavailable" });
  });
  it("rejects sandbox server credentials", async () => {
    vi.stubEnv("PADDLE_LIVE_API_KEY", "pdl_sdbx_apikey_fixture");
    expect((await POST(request({ plan: "month" }))).status).toBe(404);
    expect(api).not.toHaveBeenCalled();
  });
  it("does not start a second purchase for an active subscriber", async () => {
    accessRpc.mockResolvedValue({ data: { active: true, plan: "month", validUntil: "2027-12-01T00:00:00Z", endsAfterCancel: false }, error: null });
    expect((await POST(request({ plan: "year" }))).status).toBe(409);
    expect(api).not.toHaveBeenCalled();
  });
  it("blocks a new purchase while an expired subscription is still past due at Paddle", async () => {
    const subscriptionId = "sub_" + "s".repeat(26);
    accessRpc.mockResolvedValue({ data: { active: false, subscriptionId }, error: null });
    vi.stubEnv("PADDLE_LIVE_PORTAL_API_KEY", "pdl_live_apikey_fixture");
    api.mockResolvedValueOnce(Response.json({ data: { id: subscriptionId, customer_id: "ctm_" + "c".repeat(26), status: "past_due" } }));
    expect((await POST(request({ plan: "month" }))).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("permits a new checkout only after the prior subscription is confirmed canceled", async () => {
    const subscriptionId = "sub_" + "s".repeat(26);
    accessRpc.mockResolvedValue({ data: { active: false, subscriptionId }, error: null });
    vi.stubEnv("PADDLE_LIVE_PORTAL_API_KEY", "pdl_live_apikey_fixture");
    api.mockResolvedValueOnce(Response.json({ data: { id: subscriptionId, customer_id: "ctm_" + "c".repeat(26), status: "canceled" } }));
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft" } }));
    expect((await POST(request({ plan: "month" }))).status).toBe(201);
    expect(rpc).toHaveBeenCalledWith(liveClaim, expect.objectContaining({ p_canceled_subscription: subscriptionId }));
  });
  it("fails closed when subscription access cannot be checked", async () => {
    accessRpc.mockResolvedValue({ data: null, error: { message: "private" } });
    expect((await POST(request({ plan: "month" }))).status).toBe(503);
    expect(api).not.toHaveBeenCalled();
  });
  it("does not create a second transaction when a claim is pending", async () => {
    rpc.mockResolvedValue({ data: { status: "pending" }, error: null });
    expect((await POST(request({ plan: "month" }))).status).toBe(409);
    expect(api).not.toHaveBeenCalled();
  });
  it("resumes the existing owned transaction after checking Paddle", async () => {
    rpc.mockResolvedValue({ data: { status: "resume", transactionId: txn, priceId: month }, error: null });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft", collection_mode: "automatic", items: [{ price: { id: month }, quantity: 1 }] } }));
    const response = await POST(request({ plan: "month" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ transactionId: txn, receipt: expect.any(String) });
    expect(api.mock.calls[0][0]).toBe("https://api.paddle.com/transactions/" + txn);
  });
  it("cancels only a verified owned draft and releases its reservation without consulting checkout admission", async () => {
    rpc.mockImplementation(async (name: string) => name === liveClaim
      ? { data: { status: "claimed" }, error: null }
      : name === "release_canceled_paddle_live_checkout" ? { data: true, error: null } : { error: null });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft" } }));
    const created = await POST(request({ plan: "month" }));
    const { receipt } = await created.json();
    rpc.mockClear();
    vi.stubEnv("PADDLE_LIVE_MONTHLY_PRICE_ID", "pri_" + "c".repeat(26));
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft", collection_mode: "automatic", items: [{ price: { id: month }, quantity: 1 }] } }));
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "canceled" } }));
    expect(await (await POST(request({ abandon: receipt }))).json()).toEqual({ status: "canceled" });
    expect(api.mock.calls[2][1].method).toBe("PATCH");
    expect(rpc).not.toHaveBeenCalledWith(liveClaim, expect.anything());
    expect(rpc).toHaveBeenCalledWith("release_canceled_paddle_live_checkout", expect.objectContaining({ p_transaction: txn }));
  });
  it("recovers an owned old-price checkout without a browser receipt or enabled purchases", async () => {
    const userId = crypto.randomUUID();
    auth.mockResolvedValue({ user: { id: userId }, supabase: { rpc: accessRpc } });
    vi.stubEnv("PADDLE_LIVE_MONTHLY_PRICE_ID", "");
    vi.stubEnv("PADDLE_LIVE_YEARLY_PRICE_ID", "");
    rpc.mockImplementation(async (name: string) => name === "read_paddle_live_checkout_reservation"
      ? { data: { state: "ready", plan: "month", priceId: month, transactionId: txn }, error: null }
      : { data: true, error: null });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "ready", collection_mode: "automatic", items: [{ price: { id: month }, quantity: 1 }] } }));
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "canceled" } }));
    expect(await (await POST(request({ cancelPending: true }))).json()).toEqual({ status: "canceled" });
    expect(rpc).toHaveBeenCalledWith("read_paddle_live_checkout_reservation", { p_user: userId });
    expect(rpc).toHaveBeenCalledWith("release_canceled_paddle_live_checkout", { p_user: userId, p_transaction: txn });
  });
  it("keeps uncertain creating reservations and paid transactions blocked during recovery", async () => {
    rpc.mockResolvedValueOnce({ data: { state: "creating" }, error: null });
    expect(await (await POST(request({ cancelPending: true }))).json()).toEqual({ status: "pending" });
    expect(api).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: { state: "ready", plan: "month", priceId: month, transactionId: txn }, error: null });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "paid", collection_mode: "automatic", items: [{ price: { id: month }, quantity: 1 }] } }));
    expect(await (await POST(request({ cancelPending: true }))).json()).toEqual({ status: "pending" });
    expect(rpc).not.toHaveBeenCalledWith("release_canceled_paddle_live_checkout", expect.anything());
  });
  it("never releases a checkout if Paddle returns a different price", async () => {
    rpc.mockResolvedValue({ data: { state: "ready", plan: "month", priceId: month, transactionId: txn }, error: null });
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "ready", collection_mode: "automatic", items: [{ price: { id: year }, quantity: 1 }] } }));
    expect((await POST(request({ cancelPending: true }))).status).toBe(502);
    expect(rpc).not.toHaveBeenCalledWith("release_canceled_paddle_live_checkout", expect.anything());
  });
  it("reports when no reservation exists without contacting Paddle", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await (await POST(request({ cancelPending: true }))).json()).toEqual({ status: "none" });
    expect(api).not.toHaveBeenCalled();
  });
  it("does not accept a supplied user or transaction for recovery", async () => {
    expect((await POST(request({ cancelPending: true, userId: crypto.randomUUID() }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("never cancels or releases an already paid transaction", async () => {
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "draft" } }));
    const created = await POST(request({ plan: "month" }));
    const { receipt } = await created.json();
    api.mockResolvedValueOnce(Response.json({ data: { id: txn, status: "paid", collection_mode: "automatic", items: [{ price: { id: month }, quantity: 1 }] } }));
    expect(await (await POST(request({ abandon: receipt }))).json()).toEqual({ status: "pending" });
    expect(api).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalledWith("release_canceled_paddle_live_checkout", expect.anything());
  });
});
