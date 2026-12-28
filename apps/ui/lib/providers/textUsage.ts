import { persistUsage, usageEnabled, type Attempt, type Operation, type UsageWriter } from "./modelUsageStore";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { PlatformPrincipal } from "../platform/serverSupabase";
import type { MeasuredProvider } from "./providerDiagnostics";

const knownClients = new Set(["pontix_chrome", "pontix_chrome_reader_test", "audiofilms_server", "audiofilms_web", "audiofilms_chrome"]);
type Detail = { reason: string; row?: number; segment?: number; expected?: number; actual?: number };
type Usage = {
  reader?: { words: number; limit: number; targets: number; aligned: boolean };
  attempts: Attempt[]; validation?: Detail; repairs: string[];
  status?: "ready" | "pending" | "missing" | "failed"; cached?: boolean;
};
const context = new AsyncLocalStorage<Usage>();

// One event per authenticated text request. Only the verified principal determines attribution.
export async function measureModelRequest<T extends Response>(
  principal: PlatformPrincipal, accountId: string, mode: Operation, operation: () => Promise<T>, writer: UsageWriter,
) {
  const isText = mode === "translate" || mode === "lookup";
  if (!isText && !usageEnabled()) return operation();
  const requestId = randomUUID();
  const client = principal.authKind === "first_party" ? "2000nl"
    : knownClients.has(principal.connectedClientId ?? "") ? principal.connectedClientId! : "other";
  const usage: Usage = { attempts: [], repairs: [] };
  const started = Date.now();
  let httpStatus = 500;
  try {
    const response = await context.run(usage, operation);
    httpStatus = response.status;
    if (mode === "dictionary") {
      const cache = response.headers.get("X-Platform-Cache");
      if (cache === "hit" || cache === "provider" || cache === "pending") usage.cached = cache === "hit";
      if (cache === "pending") usage.status = "pending";
    }
    if (!isText) return response;
    response.headers.set("X-Translation-Id", requestId);
    if (response.headers.has("Access-Control-Allow-Origin")) {
      response.headers.append("Access-Control-Expose-Headers", "X-Translation-Id");
    }
    return response;
  } finally {
    await persistUsage(writer, { requestId, accountId, client, operation: mode, started,
      status: httpStatus, pending: usage.status === "pending", cached: usage.cached, attempts: usage.attempts });
    if (isText) try {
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

export async function measureDictionaryJob<T>(writer: UsageWriter, work: () => Promise<T>) {
  if (!usageEnabled()) return work();
  const started = Date.now();
  const usage: Usage = { attempts: [], repairs: [] };
  let status = 500;
  try {
    const value = await context.run(usage, work);
    status = 200;
    return value;
  } finally {
    await persistUsage(writer, { requestId: randomUUID(), accountId: null, client: "dictionary_worker",
      operation: "dictionary_job", started, status, pending: false, attempts: usage.attempts });
  }
}

const byResponse = new WeakMap<Response, Attempt>();
function count(n: unknown) {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2147483647 ? n : undefined;
}
export function textAttempt(provider: MeasuredProvider, inputCharacters?: number, model?: string) {
  const usage = context.getStore();
  if (!usage) return;
  const attempt: Attempt = { provider, inputCharacters: count(inputCharacters) };
  if (model && /^[a-zA-Z0-9._-]{1,100}$/.test(model)) attempt.model = model;
  usage.attempts.push(attempt);
  return (response: Response) => {
    attempt.status = count(response.status);
    byResponse.set(response, attempt);
  };
}
export function textTokens(response: Response, model: string, input: unknown, output: unknown, cached?: unknown, reasoning?: unknown) {
  const attempt = byResponse.get(response);
  if (!attempt) return;
  if (/^[a-zA-Z0-9._-]{1,100}$/.test(model)) attempt.model = model;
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

// These non-streaming callers consume the JSON body once. Keep each response tied
// to its own attempt even if parallel calls finish out of order.
export async function chatFetch(url: string, model: string, init: RequestInit) {
  const record = textAttempt(/\.openai\.azure\.com/i.test(url) ? "azure_openai" : "openai", undefined, model);
  const response = await fetch(url, init);
  record?.(response);
  return {
    ok: response.ok, status: response.status,
    async json() {
      const data = await response.json();
      const usage = data?.usage;
      textTokens(response, model, usage?.prompt_tokens, usage?.completion_tokens,
        usage?.prompt_tokens_details?.cached_tokens, usage?.completion_tokens_details?.reasoning_tokens);
      return data;
    },
  };
}
