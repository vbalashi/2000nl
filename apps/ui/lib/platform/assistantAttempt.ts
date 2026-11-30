export const assistantDiagnosticsSchema = 1;
export const assistantTraceHeader = "X-Dilum-Assistant-Trace";
export const assistantAttemptHeader = "X-Dilum-Assistant-Attempt";

export const assistantFailureReasons = [
  "invalid_request", "invalid_context", "invalid_article", "search_failed",
  "assistant_unavailable", "provider_failed", "invalid_tool_call", "invalid_search_query",
  "invalid_answer", "invalid_provider_json", "provider_transport_failed", "provider_timeout",
  "provider_unavailable", "assistant_access_unavailable", "assistant_allowance_exhausted",
  "assistant_operation_already_used", "assistant_operation_unconfirmed",
  "assistant_operation_cancelled", "invalid_operation_id", "first_party_required",
  "rate_limited", "http_error", "client_request_failed", "client_invalid_response", "unknown",
] as const;
export type AssistantFailureReason = typeof assistantFailureReasons[number];

export function readAssistantFailure(value: unknown): AssistantFailureReason | undefined {
  return assistantFailureReasons.find(reason => reason === value);
}

export function readAssistantAttemptId(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) ? value : undefined;
}

export type AssistantAttempt = { traceId: string; attemptId: string };
