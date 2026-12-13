import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/adminAccess", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/admin/adminServerClient", () => ({ createAdminServiceClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/admin/learnerConfiguration", () => ({ isAdminMutationOrigin: () => true }));

import { PATCH } from "@/app/api/admin/dictionaries/[id]/metadata/route";

const id = "11111111-1111-4111-8111-111111111111";
const original = {
  slug: "user-22222222222242228222222222222222-nl",
  languageCode: "nl",
  kind: "user",
  visibility: "private",
};

function update(value: typeof original) {
  return PATCH(new Request(`https://admin.example.test/api/admin/dictionaries/${id}/metadata`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expected: original, value }),
  }), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue({ userId: "operator", requestId: "request", clientContext: {} });
});

describe("admin dictionary metadata route", () => {
  it("returns a conflict when the RPC rejects a personal identity change", async () => {
    const result = { error: "personal_dictionary_identity" };
    mocks.rpc.mockResolvedValue({ data: result, error: null });

    const response = await update({ ...original, kind: "curated" });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(result);
  });

  it("preserves successful Admin visibility updates and the owner permission", async () => {
    const result = { ...original, visibility: "shared" };
    mocks.rpc.mockResolvedValue({ data: result, error: null });

    const response = await update(result);

    expect(mocks.requireAdmin).toHaveBeenCalledWith(expect.any(Request), "owner");
    expect(mocks.rpc).toHaveBeenCalledWith("admin_update_dictionary_metadata_v1", expect.objectContaining({
      p_id: id, p_expected: original, p_value: result, p_operator: "operator",
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });
});
