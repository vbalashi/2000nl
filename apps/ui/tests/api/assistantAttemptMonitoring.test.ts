/** @vitest-environment node */
import { afterEach, expect, it, vi } from "vitest";
import { assistantAttemptHeader, assistantTraceHeader } from "@/lib/platform/assistantAttempt";
import { observeAssistantReply } from "@/lib/platform/assistantAttemptMonitoring";
import { POST } from "@/app/api/library/card-assistant/diagnostics/route";

vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: async () => ({ principal: { userId: "private-account", authKind: "first_party" } }),
  jsonNoStore: (body: unknown, status = 200) => Response.json(body, { status }),
}));

afterEach(() => { vi.restoreAllMocks(); });

const traceId = "10000000-1000-4000-8000-100000000000";
const retryId = "20000000-2000-4000-8000-200000000000";

function assistantRequest(attemptId: string, signal?: AbortSignal) {
  return new Request("http://localhost/api/library/card-assistant", {
    method: "POST", signal, body: "private question",
    headers: { [assistantTraceHeader]: traceId, [assistantAttemptHeader]: attemptId },
  });
}

it("records a timed-out request and a successful retry without retaining either message", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const failure = await observeAssistantReply(assistantRequest(traceId), async () =>
    Response.json({ error: "provider_timeout", detail: "private provider error" }, { status: 502 }));
  const reply = await observeAssistantReply(assistantRequest(retryId), async () =>
    Response.json({ message: "private reply" }));

  expect(failure.status).toBe(502);
  expect(await reply.json()).toEqual({ message: "private reply" });
  expect(log.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
    { channel: "assistant_diagnostics", schema: 1, source: "server", traceId, attemptId: traceId,
      status: 502, outcome: "failed", reason: "provider_timeout", durationMs: expect.any(Number) },
    { channel: "assistant_diagnostics", schema: 1, source: "server", traceId, attemptId: retryId,
      status: 200, outcome: "ok", durationMs: expect.any(Number) },
  ]);
});

it("counts a cancelled request separately", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  await observeAssistantReply(assistantRequest(traceId, AbortSignal.abort()), async () =>
    Response.json({ error: "assistant_operation_cancelled" }, { status: 499 }));
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ outcome: "cancelled", status: 499 });
});

it("accepts a bounded browser result even when no response was received", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const submit = (reason: string) => POST(new Request("http://localhost/api/library/card-assistant/diagnostics", {
    method: "POST",
    body: JSON.stringify({ traceId, attemptId: retryId, reason, durationMs: 1500, extra: "private question" }),
  }));
  expect((await submit("private stack trace")).status).toBe(400);
  expect((await submit("client_request_failed")).status).toBe(200);
  expect(log).toHaveBeenCalledTimes(1);
  expect(JSON.parse(log.mock.calls[0][0])).toEqual({
    channel: "assistant_diagnostics", schema: 1, source: "browser", traceId, attemptId: retryId,
    outcome: "failed", reason: "client_request_failed", durationMs: 1500,
  });
});
