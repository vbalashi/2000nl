/** @vitest-environment node */
import { beforeEach, expect, it, vi } from "vitest";
import { GET as list } from "@/app/api/admin/support-requests/route";
import { GET as detail, PATCH } from "@/app/api/admin/support-requests/[id]/route";
import { POST as addEvent } from "@/app/api/admin/support-requests/[id]/events/route";
import { POST as startRun } from "@/app/api/admin/support-requests/[id]/runs/route";

const mocks = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), requireReviewer: vi.fn(), auditReview: vi.fn(),
}));
vi.mock("@/lib/admin/adminServerClient", () => ({
  createAdminServiceClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("@/lib/admin/supportReview", () => ({
  auditReview: mocks.auditReview,
  requireFeedbackReviewer: mocks.requireReviewer,
  supportStatuses: ["new", "in_progress", "waiting_for_reply", "parked", "closed"],
  reviewId: /^[0-9a-f-]{36}$/i,
}));
vi.mock("@/lib/admin/adminAccess", () => ({
  adminErrorResponse: () => Response.json({ error: "unexpected" }, { status: 500 }),
}));
vi.mock("@/lib/admin/learnerConfiguration", () => ({ isAdminMutationOrigin: () => true }));
vi.mock("@/lib/platform/serverSupabase", () => ({ jsonNoStore: (body: unknown, status = 200) => Response.json(body, { status }) }));

const id = "1b99dd2b-87d2-4e97-a65d-c56178b5c859";
const operator = { userId: "verified-owner", requestId: "request", clientContext: { clientIp: "127.0.0.1", userAgent: "test" } };

function query(table: string, result: unknown, options: { count?: number } = {}) {
  const q: any = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), filter: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: result, error: null }),
    maybeSingle: vi.fn().mockResolvedValue({ data: result, error: null }),
    limit: vi.fn().mockReturnThis(),
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
      Promise.resolve({ data: result, count: options.count ?? null, error: null }).then(resolve, reject),
  };
  return q;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireReviewer.mockResolvedValue(operator);
  mocks.auditReview.mockResolvedValue(undefined);
});

it("keeps list shape and reads one candidate and activity timestamp for each visible request", async () => {
  const item = { id, user_id: "private-user", description: "Synthetic support issue", status: "in_progress",
    created_at: "2026-12-01T00:00:00Z", issue_url: null, attachment_count: 0,
    archived_at: null, expires_at: new Date(Date.now() + 10 * 86400000).toISOString(),
    waiting_for_actor: null, waiting_for_question: null };
  const listQuery = query("support_requests", [item]);
  const countQuery = query("support_requests", null, { count: 4 });
  const candidateId = "2b99dd2b-87d2-4e97-a65d-c56178b5c859";
  const activityAt = "2026-12-03T11:30:00Z";
  const summaryQuery = query("support_requests", [{
    id, latest_candidate: [{ id: candidateId, revision: 3 }], latest_event: [{ created_at: activityAt }],
  }]);
  mocks.from.mockReturnValueOnce(listQuery).mockReturnValueOnce(countQuery).mockReturnValueOnce(summaryQuery);
  const response = await list(new Request("http://localhost/api/admin/support-requests?id=" + id));
  expect(listQuery.eq).toHaveBeenCalledWith("id", id);
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ page: 1, hasNext: false, newCount: 4, items: [{
    id, status: "in_progress", created_at: item.created_at, candidate_id: candidateId,
    candidate_revision: 3, last_activity_at: activityAt,
  }] });
  expect(body.items[0].expires_in_days).toBe(10);
  expect(body.items[0]).not.toHaveProperty("latest_event");
  expect(body.items[0]).not.toHaveProperty("latest_candidate");
  expect(listQuery.is).toHaveBeenCalledWith("archived_at", null);
  expect(countQuery.is).toHaveBeenCalledWith("archived_at", null);
  expect(summaryQuery.select).toHaveBeenCalledWith("id,latest_event:support_request_events(created_at),latest_candidate:support_request_candidates(id,revision)");
  expect(summaryQuery.in).toHaveBeenCalledWith("id", [id]);
  expect(summaryQuery.order).toHaveBeenCalledWith("created_at", { referencedTable: "latest_event", ascending: false });
  expect(summaryQuery.order).toHaveBeenCalledWith("revision", { referencedTable: "latest_candidate", ascending: false });
  expect(summaryQuery.limit).toHaveBeenCalledWith(1, { referencedTable: "latest_event" });
  expect(summaryQuery.limit).toHaveBeenCalledWith(1, { referencedTable: "latest_candidate" });

  const archivedQuery = query("support_requests", [{ ...item, archived_at: activityAt }]);
  mocks.from.mockReturnValueOnce(archivedQuery).mockReturnValueOnce(countQuery)
    .mockReturnValueOnce(query("support_requests", [{ id, latest_candidate: [], latest_event: [] }]));
  const archivedResponse = await list(new Request("http://localhost/api/admin/support-requests?archived=true"));
  expect(archivedResponse.status).toBe(200);
  expect(await archivedResponse.json()).toMatchObject({ items: [{
    id, created_at: item.created_at, last_activity_at: null, candidate_id: null, candidate_revision: null,
  }] });
  expect(archivedQuery.not).toHaveBeenCalledWith("archived_at", "is", null);
});

it("applies literal description search before paging while keeping visibility and the new counter", async () => {
  const listQuery = query("support_requests", []);
  const countQuery = query("support_requests", null, { count: 4 });
  mocks.from.mockReturnValueOnce(listQuery).mockReturnValueOnce(countQuery);
  const params = new URLSearchParams({ q: 'a*(b)_%', page: "2", status: "closed", archived: "true" });

  const response = await list(new Request(`http://localhost/api/admin/support-requests?${params}`));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ page: 2, items: [], hasNext: false, newCount: 4 });
  expect(listQuery.filter).toHaveBeenCalledWith("description", "imatch", "***=a*(b)_%");
  expect(listQuery.filter.mock.invocationCallOrder[0]).toBeLessThan(listQuery.range.mock.invocationCallOrder[0]);
  expect(listQuery.range).toHaveBeenCalledWith(25, 50);
  expect(listQuery.eq).toHaveBeenCalledWith("status", "closed");
  expect(listQuery.not).toHaveBeenCalledWith("archived_at", "is", null);
  expect(countQuery.filter).not.toHaveBeenCalled();
  expect(mocks.from).toHaveBeenCalledTimes(2);
});

it("searches the whole UUID range for a displayed Support number", async () => {
  const listQuery = query("support_requests", []);
  mocks.from.mockReturnValueOnce(listQuery).mockReturnValueOnce(query("support_requests", null));
  const result = await list(new Request("http://localhost/api/admin/support-requests?q=SUP-1B99DD2B"));

  expect(result.status).toBe(200);
  expect(listQuery.gte).toHaveBeenCalledWith("id", "1b99dd2b-0000-0000-0000-000000000000");
  expect(listQuery.lte).toHaveBeenCalledWith("id", "1b99dd2b-ffff-ffff-ffff-ffffffffffff");
});

it("adds events and immutable candidate details while preserving detail and attachment shape", async () => {
  const row = { id, status: "waiting_for_reply", expires_at: new Date(Date.now() + 86400000).toISOString(), archived_at: null };
  const eventRows = [{ id: "3b99dd2b-87d2-4e97-a65d-c56178b5c859", kind: "status_changed", actor_role: "owner", actor_label: "Owner", created_at: "2026-12-01T00:00:00Z", payload: { from: "new", to: "waiting_for_reply" } }];
  const candidate = { id: "2b99dd2b-87d2-4e97-a65d-c56178b5c859", revision: 1, state: "ready", summary: "Synthetic fix", commit_sha: "a".repeat(40), code_url: null, pr_url: null, issue_url: "https://github.com/acme/app/issues/9", test_evidence: [{ label: "unit", result: "pass" }], decision: null, decided_at: null };
  mocks.from.mockImplementation((table: string) => {
    if (table === "support_requests") return query(table, row);
    if (table === "support_request_attachments") return query(table, []);
    if (table === "support_request_events") return query(table, eventRows);
    if (table === "support_request_runs") return query(table, []);
    return query(table, [candidate]);
  });
  const response = await detail(new Request(`http://localhost/api/admin/support-requests/${id}`), { params: Promise.resolve({ id }) });
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ item: { id, status: "waiting_for_reply", candidate_revision: 1 }, attachments: [], events: eventRows, candidate });
  expect(body.item.expires_in_days).toBe(1);
  expect(Object.keys(body).sort()).toEqual(["attachments", "candidate", "events", "item", "runs"]);
});

it("sends lifecycle updates through the atomic RPC and preserves the legacy status/issueUrl patch", async () => {
  mocks.rpc.mockResolvedValue({ data: { item: { id, status: "parked", archived_at: null } }, error: null });
  const response = await PATCH(new Request(`http://localhost/api/admin/support-requests/${id}`, {
    method: "PATCH", headers: { origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ status: "parked", statusNote: "Waiting for a product decision", archived: false }),
  }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("update_support_request_v2", expect.objectContaining({
    p_id: id, p_actor_role: "owner", p_actor_label: "Owner",
    p_patch: { status: "parked", statusNote: "Waiting for a product decision", archived: false },
  }));
});

it("rejects stale candidate approval without converting it into a request update", async () => {
  mocks.rpc.mockResolvedValue({ data: { error: "stale_candidate" }, error: null });
  const response = await PATCH(new Request(`http://localhost/api/admin/support-requests/${id}`, {
    method: "PATCH", headers: { origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ candidateDecision: { candidateId: "2b99dd2b-87d2-4e97-a65d-c56178b5c859", revision: 2, decision: "accept" } }),
  }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "stale_candidate" });
});

it("appends bounded timeline evidence with author derived from the verified owner session", async () => {
  mocks.rpc.mockResolvedValue({ data: { id: "3b99dd2b-87d2-4e97-a65d-c56178b5c859", kind: "quote_selected", actor_role: "owner" }, error: null });
  const response = await addEvent(new Request(`http://localhost/api/admin/support-requests/${id}/events`, {
    method: "POST", headers: { origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ kind: "quote_selected", payload: { quote: "Synthetic selected line", source: "support_message" }, actorRole: "agent" }),
  }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();

  const accepted = await addEvent(new Request(`http://localhost/api/admin/support-requests/${id}/events`, {
    method: "POST", headers: { origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ kind: "quote_selected", payload: { quote: "Synthetic selected line", source: "support_message" } }),
  }), { params: Promise.resolve({ id }) });
  expect(accepted.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("append_support_request_event_v1", expect.objectContaining({
    p_id: id, p_kind: "quote_selected", p_actor_role: "owner", p_actor_label: "Owner",
  }));
});

it("creates an idempotent Support run from the verified owner identity, never from body actor fields", async () => {
  const key = "4b99dd2b-87d2-4e97-a65d-c56178b5c859";
  const run = { id: "5b99dd2b-87d2-4e97-a65d-c56178b5c859", request_id: id, status: "queued", owner_message: "Analyze the synthetic report" };
  mocks.rpc.mockResolvedValue({ data: run, error: null });
  const makeRequest = (body: unknown) => new Request(`http://localhost/api/admin/support-requests/${id}/runs`, {
    method: "POST", headers: { origin: "http://localhost", "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify(body),
  });
  const context = { params: Promise.resolve({ id }) };
  const spoofed = await startRun(makeRequest({ message: "Analyze the synthetic report", actorRole: "agent" }), context);
  expect(spoofed.status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();

  const first = await startRun(makeRequest({ message: "Analyze the synthetic report" }), context);
  const replay = await startRun(makeRequest({ message: "Analyze the synthetic report" }), context);
  expect(first.status).toBe(202);
  expect(replay.status).toBe(202);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  expect(mocks.rpc).toHaveBeenLastCalledWith("start_support_request_run_v1", expect.objectContaining({
    p_request: id, p_idempotency: key, p_owner: operator.userId, p_message: "Analyze the synthetic report",
  }));
});

it.each([
  ["語".repeat(4000), 202],
  ["\u0001".repeat(4000), 202],
  ["a".repeat(4001), 400],
  ["a\u0000b", 400],
])("bounds serialized Support messages independently of the editor limit (case %#)", async (message, status) => {
  mocks.rpc.mockResolvedValue({ data: { status: "queued" }, error: null });
  const response = await startRun(new Request(`http://localhost/api/admin/support-requests/${id}/runs`, {
    method: "POST",
    headers: {
      origin: "http://localhost", "content-type": "application/json",
      "idempotency-key": "4b99dd2b-87d2-4e97-a65d-c56178b5c859",
    },
    body: JSON.stringify({ message }),
  }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(status);
  expect(mocks.rpc).toHaveBeenCalledTimes(status === 202 ? 1 : 0);
});

it("returns a conflict without run data when a Support run key belongs to a different submission", async () => {
  mocks.rpc.mockResolvedValue({ data: { error: "idempotency_conflict" }, error: null });
  const response = await startRun(new Request(`http://localhost/api/admin/support-requests/${id}/runs`, {
    method: "POST",
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
      "idempotency-key": "4b99dd2b-87d2-4e97-a65d-c56178b5c859",
    },
    body: JSON.stringify({ message: "Different synthetic message" }),
  }), { params: Promise.resolve({ id }) });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "idempotency_conflict" });
});

it("polls active runs without reading the request history, attachments or messages", async () => {
  const request = query("support_requests", { id });
  const otherId = "2b99dd2b-87d2-4e97-a65d-c56178b5c859";
  const active = query("support_request_runs", [{ id }, { id: otherId }], { count: 2 });
  const latest = query("support_request_runs", [{ id }]);
  mocks.from.mockReturnValueOnce(request).mockReturnValueOnce(active).mockReturnValueOnce(latest);
  const response = await detail(new Request(`http://localhost/ticket?view=status`), { params: Promise.resolve({ id }) });
  expect(await response.json()).toEqual({ activeRunCount: 2, activeRunIds: [id, otherId], latestRunId: id });
  expect(request.select).toHaveBeenCalledWith("id");
  expect(request.gt).toHaveBeenCalledWith("expires_at", expect.any(String));
  expect(active.select).toHaveBeenCalledWith("id", { count: "exact" });
  expect(active.in).toHaveBeenCalledWith("status", ["queued", "running"]);
  expect(active.eq).toHaveBeenCalledWith("request_id", id);
  expect(active.order).toHaveBeenCalledWith("id");
  expect(active.limit).toHaveBeenCalledWith(50);
  expect(latest.limit).toHaveBeenCalledWith(1);
  expect(mocks.from.mock.calls.flat()).toEqual(["support_requests", "support_request_runs", "support_request_runs"]);
  expect(mocks.auditReview).toHaveBeenCalledWith(operator, "support_request", id, "feedback.detail.read");
});

it("reports an incomplete active set without losing the total count", async () => {
  mocks.from.mockReturnValueOnce(query("support_requests", { id }))
    .mockReturnValueOnce(query("support_request_runs", [{ id }], { count: 51 }))
    .mockReturnValueOnce(query("support_request_runs", [{ id }]));
  const response = await detail(new Request("http://localhost/ticket?view=status"), { params: Promise.resolve({ id }) });
  expect(await response.json()).toEqual({ activeRunCount: 51, activeRunIds: null, latestRunId: id });
});

it("keeps a run completion during the detail read visible to the next status poll", async () => {
  const completedRun = { id, status: "completed", created_at: "2026-12-01T10:20:30Z" };
  const parent = {
    id, status: "waiting_for_reply", waiting_for_actor: "owner", waiting_for_question: "What happened?",
    expires_at: new Date(Date.now() + 86400000).toISOString(),
  };
  mocks.from.mockReturnValueOnce(query("support_request_runs", [{ id }], { count: 1 }))
    .mockReturnValueOnce(query("support_request_runs", [{ id }]))
    .mockReturnValueOnce(query("support_requests", parent))
    .mockReturnValueOnce(query("support_request_attachments", []))
    .mockReturnValueOnce(query("support_request_events", []))
    .mockReturnValueOnce(query("support_request_candidates", []))
    .mockReturnValueOnce(query("support_request_runs", [completedRun]))
    .mockReturnValueOnce(query("support_request_events", [{ actor_role: "agent" }]));

  const response = await detail(new Request("http://localhost/ticket", { headers: { "X-Support-History": "paged" } }),
    { params: Promise.resolve({ id }) });

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ item: parent, runs: [completedRun], activeRunCount: 1,
    activeRunIds: [id], latestRunId: id, waitingActorRole: "agent", before: { events: null, runs: null } });
  expect(mocks.from.mock.calls.slice(0, 3).flat()).toEqual(["support_request_runs", "support_request_runs", "support_requests"]);
});

it.each(["events", "runs"])("pages %s from the newest rows and preserves timestamp precision across ties", async kind => {
  const created_at = "2026-12-01T10:20:30.123456+00:00";
  const rows = Array.from({ length: 51 }, (_, i) => ({
    created_at, id: "00000000-0000-4000-8000-" + (1000 - i).toString().padStart(12, "0"),
  }));
  const page = query("history", rows);
  const before = `${created_at}|${id}`;
  mocks.from.mockReturnValueOnce(query("support_requests", { id })).mockReturnValueOnce(page);
  const result = await detail(new Request(`http://localhost/ticket?${new URLSearchParams({ view: kind, before })}`),
    { params: Promise.resolve({ id }) });
  expect(await result.json()).toEqual({ rows: rows.slice(0, 50).reverse(), before: `${created_at}|${rows[49].id}` });
  expect(page.order.mock.calls).toEqual([["created_at", { ascending: false }], ["id", { ascending: false }]]);
  expect(page.limit).toHaveBeenCalledWith(51);
  expect(page.or).toHaveBeenCalledWith(`created_at.lt.${created_at},and(created_at.eq.${created_at},id.lt.${id})`);
  expect(mocks.from.mock.calls.flat()).toEqual(["support_requests", "support_request_" + kind]);
});

it("rejects malformed history cursors and keeps expired requests out of every view", async () => {
  const ctx = { params: Promise.resolve({ id }) };
  const invalid = await detail(new Request("http://localhost/ticket?view=events&before=invalid"), ctx);
  expect(invalid.status).toBe(400);
  const impossibleDay = new URLSearchParams({ view: "runs", before: `2026-02-31T12:34:56.123456Z|${id}` });
  expect((await detail(new Request("http://localhost/ticket?" + impossibleDay), ctx)).status).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
  for (const view of ["status", "events", "runs"]) {
    mocks.from.mockReturnValueOnce(query("support_requests", null));
    const response = await detail(new Request("http://localhost/ticket?view=" + view), ctx);
    expect(response.status).toBe(404);
  }
  expect(mocks.from.mock.calls.flat()).toEqual(Array(3).fill("support_requests"));
  expect(mocks.requireReviewer).toHaveBeenCalledTimes(5);
});
