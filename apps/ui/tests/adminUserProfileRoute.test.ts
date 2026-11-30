import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), writeAdminAuditEvent: vi.fn(), getAdminUser: vi.fn(), rpc: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/adminAccess", () => ({
  adminErrorResponse: (error: { status?: number; code?: string }) => Response.json({ error: error.code ?? "unavailable" }, { status: error.status ?? 503 }),
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@/lib/admin/adminAuditRepository", () => ({ writeAdminAuditEvent: mocks.writeAdminAuditEvent }));
vi.mock("@/lib/admin/adminServerClient", () => ({ createAdminServiceClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/admin/userRepository", () => ({ getAdminUser: mocks.getAdminUser }));

import { GET } from "@/app/api/admin/users/[id]/route";

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("admin user profile route", () => {
  const id = "11111111-1111-4111-8111-111111111111";

  it("requires users.read, returns only the profile projection, and audits the read", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "operator-1", requestId: "request-1", clientContext: {}, permissions: ["users.read"] });
    mocks.getAdminUser.mockResolvedValue({ userId: id, email: "person@example.test", createdAt: "2026-10-01T00:00:00Z", lastSignInAt: null, personalListCount: 0, personalEntryLinkCount: 0 });

    const response = await GET(new Request(`https://2000.dilum.io/api/admin/users/${id}`), { params: Promise.resolve({ id }) });

    expect(mocks.requireAdmin).toHaveBeenCalledWith(expect.any(Request), "users.read");
    expect(mocks.getAdminUser).toHaveBeenCalledWith(id);
    expect(mocks.writeAdminAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "user.profile.read", targetType: "user_profile", targetId: id, outcome: "success" }));
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ userId: id, personalListCount: 0, personalEntryLinkCount: 0 });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([["staging", true], ["production", false]])(
    "checks removal eligibility for the owner on %s only when enabled",
    async (environment, available) => {
      vi.stubEnv("DEPLOYMENT_ENV", environment);
      vi.stubEnv("ADMIN_QA_ACCOUNT_REMOVAL_ENABLED", "true");
      mocks.requireAdmin.mockResolvedValue({
        userId: "operator-1", requestId: "request-1", clientContext: {}, permissions: ["owner", "users.read"],
      });
      mocks.getAdminUser.mockResolvedValue({ userId: id, email: "person@example.test" });
      mocks.rpc.mockResolvedValue({ data: true, error: null });
      const response = await GET(new Request(`https://app.example.test/api/admin/users/${id}`), {
        params: Promise.resolve({ id }),
      });
      expect(response.status).toBe(200);
      expect((await response.json()).qaRemovalAvailable).toBe(available ? true : undefined);
      if (available) {
        expect(mocks.rpc).toHaveBeenCalledWith("admin_qa_removal_available_v1", {
          p_operator: "operator-1", p_user: id,
        });
      } else {
        expect(mocks.rpc).not.toHaveBeenCalled();
      }
    },
  );

  it("rejects malformed identifiers without querying account data", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "operator-1", requestId: "request-1", clientContext: {}, permissions: ["users.read"] });
    const response = await GET(new Request("https://2000.dilum.io/api/admin/users/not-a-uuid"), { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(response.status).toBe(404);
    expect(mocks.getAdminUser).not.toHaveBeenCalled();
  });

  it("returns not-found and records the profile lookup", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "operator-1", requestId: "request-1", clientContext: {}, permissions: ["users.read"] });
    mocks.getAdminUser.mockResolvedValue(null);
    const response = await GET(new Request(`https://2000.dilum.io/api/admin/users/${id}`), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(404);
    expect(mocks.writeAdminAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "user.profile.read", targetId: id, outcome: "failure" }));
  });

  it("does not query profile facts without users.read", async () => {
    mocks.requireAdmin.mockRejectedValue({ status: 403, code: "forbidden" });
    const response = await GET(new Request(`https://2000.dilum.io/api/admin/users/${id}`), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(403);
    expect(mocks.getAdminUser).not.toHaveBeenCalled();
  });
});
