import { consumeAudioRateLimit } from "@/lib/audio/audioRateLimit";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { readAssistantAttemptId } from "@/lib/platform/assistantAttempt";
import { recordAssistantAttempt } from "@/lib/platform/assistantAttemptMonitoring";
import { getAuthenticatedSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  if (!consumeAudioRateLimit("assistant-diagnostics:" + auth.principal.userId).allowed) {
    return jsonNoStore({ error: "rate_limited" }, 429);
  }
  const parsed = await readBoundedJson(request, 512);
  if ("error" in parsed) return jsonNoStore({ error: "invalid_diagnostics" }, 400);
  const body = parsed.body as Record<string, unknown> | null;
  const attemptId = readAssistantAttemptId(body?.attemptId);
  const traceId = readAssistantAttemptId(body?.traceId);
  const durationMs = body?.durationMs;
  const reason = body?.reason;
  if (!attemptId || !traceId || typeof durationMs !== "number" || !Number.isInteger(durationMs)
    || durationMs < 0 || durationMs > 600_000
    || (reason !== "client_request_failed" && reason !== "client_invalid_response" && reason !== "http_error")) {
    return jsonNoStore({ error: "invalid_diagnostics" }, 400);
  }
  recordAssistantAttempt({ attemptId, traceId }, durationMs, { source: "browser", outcome: "failed", reason });
  return jsonNoStore({ recorded: true });
}
