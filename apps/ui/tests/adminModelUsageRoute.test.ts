import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/model-usage/route";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), audit: vi.fn(), rpc: vi.fn(), run: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/adminAccess", () => ({
  requireAdmin: mocks.authorize,
  adminErrorResponse: (error: { status?: number }) => Response.json({}, { status: error.status ?? 503 }),
}));
vi.mock("@/lib/admin/adminServerClient", () => ({ createAdminServiceClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/admin/adminAuditRepository", () => ({ writeAdminAuditEvent: mocks.audit }));

const account = "11111111-1111-4111-8111-111111111111";
const totals = { calls: 2, requests: 1, missing: 1, failed: 0, cached: 0, pending: 0, avg_ms: 42,
  tokens_in: 100, tokens_out: null, chars: null };
const report = {
  since: "2026-10-04T20:00:00Z", until: "2026-10-05T20:00:00Z", total: totals, accountCount: 1,
  accounts: [{ ...totals, key: account }], services: [{ ...totals, key: "pontix" }],
  operations: [{ ...totals, key: "translate" }], clients: [{ ...totals, key: "pontix_chrome" }],
  hours: [{ ...totals, key: "2026-10-05T14:00:00Z" }], modelCount: 1,
  models: [{ calls: 2, missing: 1, failed: 1, tokens_in: 100, tokens_out: null, chars: null,
    provider: "azure_openai", model: "test-1", reasoning: null, cached_in: 30, cached_reports: 1, character_reports: 0 }],
};
function read(query = "", id?: string) {
  return GET(new Request("https://example.test/api/admin/model-usage" + query, {
    headers: id ? { "X-Admin-Account-Id": id } : {},
  }));
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ userId: "operator", requestId: "req" });
  mocks.rpc.mockReturnValue({ abortSignal: mocks.run });
  mocks.run.mockResolvedValue({ data: { ...report, prompt: "private", accounts: [{ ...report.accounts[0], email: "private" }],
    models: [{ ...report.models[0], response: "private" }] } });
});

it("requires owner, projects only metrics, preserves unknowns and audits account reads", async () => {
  const response = await read("?days=1&service=pontix&operation=translate", account);
  expect(mocks.authorize).toHaveBeenCalledWith(expect.any(Request), "owner");
  expect(mocks.rpc).toHaveBeenCalledWith("admin_model_usage_v1", {
    p_days: 1, p_service: "pontix", p_operation: "translate", p_account: account, p_page: 1,
  });
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "user.activity.read", targetId: account,
    operatorUserId: "operator", targetType: "model_usage_account" }));
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual(report);
});

it.each([401, 403])("enforces access before parsing filters or reading data (%i)", async status => {
  mocks.authorize.mockRejectedValue({ status });
  expect((await read("?days=invalid")).status).toBe(status);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each(["days=31", "page=0", "page=2&page=3", "account=foo", "service=invalid", "operation=foo"])(
  "rejects invalid filters %s", async query => {
    expect((await read("?" + query)).status).toBe(400);
    expect((await read("", "invalid")).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

it("withholds the report on failed audit or RPC and rejects malformed rows", async () => {
  mocks.audit.mockRejectedValueOnce(Error("private"));
  const response = await read();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain(account);
  mocks.run.mockResolvedValueOnce({ error: Error("private") });
  expect((await read()).status).toBe(503);
  mocks.run.mockResolvedValueOnce({ data: { ...report, total: { ...totals, calls: -1 } } });
  expect((await read()).status).toBe(503);
  expect((await read("", "22222222-2222-4222-8222-222222222222")).status).toBe(503);
});
