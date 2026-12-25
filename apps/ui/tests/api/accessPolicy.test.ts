// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { GET, PATCH } from "@/app/api/admin/access-policy/route";
import { getAccessPolicy } from "@/lib/accessPolicyServer";

const { rpc, requireAdmin } = vi.hoisted(() => ({ rpc: vi.fn(), requireAdmin: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/adminServerClient", () => ({ createAdminServiceClient: () => ({ rpc }) }));
vi.mock("@/lib/admin/adminAccess", () => ({
  requireAdmin, adminErrorResponse: () => new Response(null, { status: 403 }),
}));
const policy = { commercialEnabled: false, guestsEnabled: true, dailyLimit: 20, gameDailyLimit: 20, version: 2 };
const origin = "https://admin.example.test";
function request(patch: unknown, from = origin) {
  return new Request(origin + "/api/admin/access-policy", {
    method: "PATCH", headers: { origin: from },
    body: JSON.stringify({ patch, reason: "close preview", actor: "not trusted" }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ADMIN_SITE_URL", origin);
  requireAdmin.mockResolvedValue({ userId: "operator" });
  rpc.mockResolvedValue({ data: policy });
});

it("reads live policy without a cached fallback", async () => {
  expect(await getAccessPolicy()).toEqual(policy);
  rpc.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { ...policy, guestsEnabled: "false" } });
  await expect(getAccessPolicy()).rejects.toThrow();
  await expect(getAccessPolicy()).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(3);
});
it("only permits owners to read or change the policy", async () => {
  requireAdmin.mockRejectedValue(new Error());
  expect((await GET(request({}))).status).toBe(403);
  expect((await PATCH(request({ guestsEnabled: false }))).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});
it("rejects cross-origin requests, mode changes, malformed limits and empty patches", async () => {
  expect((await PATCH(request({ guestsEnabled: false }, "https://other.test"))).status).toBe(403);
  for (const patch of [{}, { gameDailyLimit: -1 }, { gameDailyLimit: 2.5 }, { dailyLimit: 0 }, { dailyLimit: 2.5 }, { commercialEnabled: true }, { guestsEnabled: "true" }]) {
    expect((await PATCH(request(patch))).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});
it.each([{ guestsEnabled: false }, { dailyLimit: 25 }, { gameDailyLimit: 12 }, { dailyLimit: 15, gameDailyLimit: 25 }, { dailyLimit: null }])("records the verified operator and only the requested field %o", async patch => {
  const req = request(patch);
  const res = await PATCH(req);
  expect(requireAdmin).toHaveBeenCalledWith(req, "owner");
  expect(rpc).toHaveBeenCalledWith("set_access_policy", { p_patch: patch, p_reason: "close preview", p_actor: "operator" });
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(await res.json()).toEqual(policy);
});
