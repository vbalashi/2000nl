import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/adminAccess", () => ({
  requireAdmin: mocks.requireAdmin,
  adminErrorResponse: (error: { status?: number }) => Response.json({}, { status: error.status ?? 503 }),
}));
vi.mock("@/lib/admin/adminServerClient", () => ({ createAdminServiceClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/runtime/publicConfig", () => ({ runtimeEnv: () => undefined }));

import { GET, PUT } from "@/app/api/admin/learner-groups/route";

const origin = "https://example.test";
const url = `${origin}/api/admin/learner-groups`;
const value = {
  key: "beta", name: "Beta", description: null,
  assignOnRegistration: false, assignOnInvitation: true, grantsPremium: true,
};
const create = { groupId: null, revision: null, value };

function put(body: object, requestOrigin = origin) {
  return PUT(new Request(url, { method: "PUT", headers: { origin: requestOrigin }, body: JSON.stringify(body) }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue({ userId: "operator", requestId: "request" });
  mocks.rpc.mockResolvedValue({ data: { group: value }, error: null });
});

it("reads the catalog on behalf of the verified owner", async () => {
  mocks.rpc.mockResolvedValue({ data: { groups: [] }, error: null });
  const reply = await GET(new Request(url));
  expect(mocks.requireAdmin).toHaveBeenCalledWith(expect.any(Request), "owner");
  expect(mocks.rpc).toHaveBeenCalledWith("admin_read_learner_groups_v1", { p_operator: "operator" });
  expect(reply.headers.get("cache-control")).toContain("no-store");
  expect(await reply.json()).toEqual({ groups: [] });
});

it("rejects cross-origin, non-owner and malformed writes before calling the database", async () => {
  expect((await put(create, "https://other.test")).status).toBe(403);
  expect((await put({ ...create, revision: "a".repeat(32) })).status).toBe(400);
  mocks.requireAdmin.mockRejectedValue({ status: 403 });
  expect((await put(create)).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("binds create and update to the verified operator and reports stale revisions", async () => {
  expect((await put(create)).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("admin_save_learner_group_v1", {
    p_operator: "operator", p_request: "request", p_group: null, p_revision: null, p_value: value,
  });

  mocks.rpc.mockResolvedValue({ data: { error: "stale_revision" }, error: null });
  const groupId = "22222222-2222-4222-8222-222222222222";
  const revision = "a".repeat(32);
  expect((await put({ groupId, revision, value })).status).toBe(409);
  expect(mocks.rpc).toHaveBeenLastCalledWith("admin_save_learner_group_v1", {
    p_operator: "operator", p_request: "request", p_group: groupId, p_revision: revision, p_value: value,
  });
});
