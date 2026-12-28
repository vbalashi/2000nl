import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { PlatformPrincipal } from "../platform/serverSupabase";
import type { MeasuredProvider } from "./providerDiagnostics";

const knownClients = new Set(["pontix_chrome", "pontix_chrome_reader_test", "audiofilms_server", "audiofilms_web", "audiofilms_chrome"]);
type Attempt = {
  provider: MeasuredProvider; model?: string; inputTokens?: number; outputTokens?: number;
  cachedInputTokens?: number; reasoningTokens?: number;
};
type Detail = { reason: string; row?: number; segment?: number; expected?: number; actual?: number };
type Usage = {
  reader?: { words: number; limit: number; targets: number; aligned: boolean };
  attempts: Attempt[]; validation?: Detail; repairs: string[];
  status?: "ready" | "pending" | "missing" | "failed"; cached?: boolean;
};
const context = new AsyncLocalStorage<Usage>();

// One event per authenticated text request. Only the verified principal determines attribution.
export async function measureTextRequest<T extends Response>(
  principal: PlatformPrincipal, mode: "translate" | "lookup", operation: () => Promise<T>,
) {
  const requestId = randomUUID();
  const client = principal.authKind === "first_party" ? "2000nl"
    : knownClients.has(principal.connectedClientId ?? "") ? principal.connectedClientId : "other";
  const usage: Usage = { attempts: [], repairs: [] };
  const started = Date.now();
  let httpStatus = 500;
  try {
    const response = await context.run(usage, operation);
    httpStatus = response.status;
    response.headers.set("X-Translation-Id", requestId);
    if (response.headers.has("Access-Control-Allow-Origin")) {
      response.headers.append("Access-Control-Expose-Headers", "X-Translation-Id");
    }
    return response;
  } finally {
    try {
      console.info(JSON.stringify({
        channel: "text_translation_usage", schema: 1, receivedAt: new Date().toISOString(),
        requestId, client, mode, httpStatus, elapsedMs: Date.now() - started, ...usage,
      }));
    } catch { /* Diagnostics cannot fail a translation. */ }
  }
}

export function textResult(payload: unknown) {
  const usage = context.getStore();
  if (!usage || !payload || typeof payload !== "object") return;
  const { status, cached } = payload as Record<string, unknown>;
  if (status === "pending" || status === "missing" || status === "ready" || status === "failed") usage.status = status;
  if (typeof cached === "boolean") usage.cached = cached;
}

export function textAttempt(provider: MeasuredProvider) {
  context.getStore()?.attempts.push({ provider });
}
export function textTokens(model: string, input: unknown, output: unknown, cached?: unknown, reasoning?: unknown) {
  const attempt = context.getStore()?.attempts.at(-1);
  if (!attempt) return;
  if (/^[a-zA-Z0-9._-]{1,100}$/.test(model)) attempt.model = model;
  const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  attempt.inputTokens = count(input);
  attempt.outputTokens = count(output);
  attempt.cachedInputTokens = count(cached);
  attempt.reasoningTokens = count(reasoning);
}
export function readerIssue(reason: string, row?: number, segment?: number, expected?: number, actual?: number) {
  const usage = context.getStore();
  if (usage) usage.validation = { reason, row, segment, expected, actual };
}
export function readerRepair(reason: "target_order" | "segment_spacing") {
  const repairs = context.getStore()?.repairs;
  if (repairs && !repairs.includes(reason)) repairs.push(reason);
}

export function readerDimensions(words: number, limit: number, targets: number, aligned: boolean) {
  const usage = context.getStore();
  if (usage) usage.reader = { words, limit, targets, aligned };
}
