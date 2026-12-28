// Aggregate server JSON logs from stdin. Never echo log lines or request IDs.
import { createInterface } from "node:readline";
const totals = new Map(), seen = new Set();
const clients = ["2000nl", "pontix_chrome", "pontix_chrome_reader_test", "audiofilms_server", "audiofilms_web", "audiofilms_chrome", "other"];
for await (const line of createInterface({ input: process.stdin })) {
  let event;
  try { event = JSON.parse(line.slice(line.indexOf("{"))); } catch { continue; }
  if (event?.channel !== "text_translation_usage" || event.schema !== 1 || !clients.includes(event.client)
    || !Array.isArray(event.attempts) || typeof event.requestId !== "string" || seen.has(event.requestId)) continue;
  seen.add(event.requestId);
  const t = totals.get(event.client) ?? { requests: 0, lookups: 0, cached: 0, pending: 0, failed: 0, repaired: 0,
    attempts: 0, withoutUsage: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0 };
  totals.set(event.client, t);
  t.requests++;
  if (event.mode === "lookup") t.lookups++;
  if (event.cached === true) t.cached++;
  if (event.status === "pending") t.pending++;
  if (event.httpStatus >= 400) t.failed++;
  if (event.repairs?.length && event.status === "ready") t.repaired++;
  for (const a of event.attempts) {
    t.attempts++;
    const valid = n => Number.isSafeInteger(n) && n >= 0;
    if (!valid(a?.inputTokens) || !valid(a?.outputTokens)) t.withoutUsage++;
    for (const key of ["inputTokens", "outputTokens", "cachedInputTokens", "reasoningTokens"])
      if (valid(a?.[key])) t[key] += a[key];
  }
}
console.log(JSON.stringify(Object.fromEntries(totals), null, 2));
