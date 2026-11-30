import { randomUUID } from "node:crypto";
import {
  assistantDiagnosticsSchema, assistantAttemptHeader, assistantTraceHeader, readAssistantAttemptId, readAssistantFailure,
  type AssistantAttempt, type AssistantFailureReason,
} from "./assistantAttempt";

type Result =
  | { source: "server"; outcome: "ok" | "failed" | "cancelled" | "blocked"; status: number; reason?: AssistantFailureReason }
  | { source: "browser"; outcome: "failed"; reason: "client_request_failed" | "client_invalid_response" | "http_error" };

export function recordAssistantAttempt(attempt: AssistantAttempt, durationMs: number, result: Result) {
  try {
    console.info(JSON.stringify({
      channel: "assistant_diagnostics", schema: assistantDiagnosticsSchema, ...attempt, durationMs, ...result,
    }));
  } catch { /* Diagnostics must not change the request outcome. */ }
}

export async function observeAssistantReply(request: Request, work: () => Promise<Response>) {
  const attemptId = readAssistantAttemptId(request.headers.get(assistantAttemptHeader)) ?? randomUUID();
  const traceId = readAssistantAttemptId(request.headers.get(assistantTraceHeader)) ?? attemptId;
  const start = performance.now();
  let result: Result = { source: "server", outcome: "failed", status: 500, reason: "unknown" };
  try {
    const response = await work();
    const status = response.status;
    const outcome = request.signal.aborted || status === 499 ? "cancelled"
      : response.ok ? "ok" : status >= 500 ? "failed" : "blocked";
    const reason = response.ok ? undefined : await response.clone().json()
      .then(body => readAssistantFailure(body?.error), () => undefined);
    result = { source: "server", outcome, status, ...(reason ? { reason } : {}) };
    return response;
  } finally {
    if (request.signal.aborted) result.outcome = "cancelled";
    recordAssistantAttempt({ attemptId, traceId }, Math.round(performance.now() - start), result);
  }
}
