import type { SupabaseClient } from "@supabase/supabase-js";
import type { MeasuredProvider } from "./providerDiagnostics";

export type Operation = "translate" | "lookup" | "dictionary" | "draft" | "article" |
  "assistant" | "reader_discussion" | "clarify_selection" | "caption_discussion" | "dictionary_job";
export type Attempt = {
  provider: MeasuredProvider; model?: string; status?: number; inputCharacters?: number;
  inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; reasoningTokens?: number;
};
export type UsageWriter = () => SupabaseClient | null;
export function usageEnabled() {
  // Opt in only within the staging pilot. Never infer consent from existing provider keys.
  return process.env.DEPLOYMENT_ENV === "staging" && process.env.MODEL_USAGE_ENABLED === "1";
}

export async function persistUsage(writer: UsageWriter, event: {
  requestId: string; accountId: string | null; client: string; operation: Operation;
  started: number; status: number; cached?: boolean; pending: boolean; attempts: Attempt[];
}) {
  if (!usageEnabled()) return;
  try {
    const db = writer();
    if (!db) throw Error();
    const { error } = await db.rpc("record_model_usage_v1", {
      p_request: event.requestId, p_account: event.accountId, p_client: event.client,
      p_operation: event.operation, p_started: new Date(event.started).toISOString(),
      p_duration: Math.max(0, Date.now() - event.started), p_status: event.status,
      p_cached: event.cached ?? null, p_pending: event.pending, p_attempts: event.attempts,
    }).abortSignal(AbortSignal.timeout(1200));
    if (error) throw Error();
  } catch {
    // No retries, raw DB errors, provider data or account identifiers in logs.
    console.warn("model_usage_write_failed");
  }
}
