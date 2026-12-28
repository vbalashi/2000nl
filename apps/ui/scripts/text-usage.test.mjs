import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
test("separates clients and cache hits, deduplicates events, includes failed spend and flags missing usage", () => {
  const base = { channel: "text_translation_usage", schema: 1, client: "pontix_chrome_reader_test", requestId: "a",
    httpStatus: 502, attempts: [{ inputTokens: 10, outputTokens: 3, cachedInputTokens: 4, reasoningTokens: 1 }] };
  const rows = [base, base, { ...base, requestId: "b", httpStatus: 200, cached: true, attempts: [] },
    { ...base, client: "audiofilms_web", requestId: "c", attempts: [{}] }];
  const output = execFileSync(process.execPath, [fileURLToPath(new URL("text-usage.mjs", import.meta.url))],
    { input: "invalid\n" + rows.map(row => JSON.stringify(row)).join("\n") });
  const result = JSON.parse(String(output));
  assert.deepEqual(result.pontix_chrome_reader_test, { requests: 2, lookups: 0, cached: 1, pending: 0,
    failed: 1, repaired: 0, attempts: 1, withoutUsage: 0, inputTokens: 10, outputTokens: 3, cachedInputTokens: 4, reasoningTokens: 1 });
  assert.equal(result.audiofilms_web.withoutUsage, 1);
});
