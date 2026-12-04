import { readFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import {
  createProductAnalyticsQueueClient,
  readProductAnalyticsConfig,
  runProductAnalyticsPass,
} from "../lib/analytics/productAnalyticsServer";

async function qualify() {
  if (process.env.DEPLOYMENT_ENV !== "staging" || process.env.PRODUCT_ANALYTICS_ENABLED === "true") {
    throw new Error("Run only inside a staging image without an active product analytics worker");
  }
  const input = JSON.parse(readFileSync(0, "utf8")) as Record<string, unknown> | null;
  if (!input || typeof input.projectToken !== "string" || typeof input.distinctIdSecret !== "string"
    || !Array.isArray(input.syntheticUserIds) || !input.syntheticUserIds.every(id => typeof id === "string")) {
    throw new Error("Invalid staging qualification settings");
  }
  const durationSeconds = input.durationSeconds ?? 900;
  if (typeof durationSeconds !== "number" || !Number.isInteger(durationSeconds)
    || durationSeconds < 30 || durationSeconds > 1800) {
    throw new Error("Invalid staging qualification duration");
  }
  const config = readProductAnalyticsConfig({
    DEPLOYMENT_ENV: process.env.DEPLOYMENT_ENV,
    PRODUCT_ANALYTICS_ENABLED: "true",
    PRODUCT_ANALYTICS_POSTHOG_PROJECT_TOKEN: input.projectToken,
    PRODUCT_ANALYTICS_DISTINCT_ID_SECRET: input.distinctIdSecret,
    PRODUCT_ANALYTICS_STAGING_USER_IDS: input.syntheticUserIds.join(","),
  });
  const queue = createProductAnalyticsQueueClient();
  if (!config || !queue) throw new Error("Staging analytics configuration is incomplete");

  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => stop.abort());
  }
  const deadline = Date.now() + durationSeconds * 1000;
  let ready = false;
  while (!stop.signal.aborted && Date.now() < deadline) {
    const result = await runProductAnalyticsPass(config, queue);
    if (!ready) {
      console.log("Staging analytics capture lease ready");
      ready = true;
    }
    if (result.accepted || result.dropped || result.retry) console.log(JSON.stringify(result));
    const remaining = Math.min(20_000, deadline - Date.now());
    if (remaining > 0) {
      await pause(remaining, undefined, { signal: stop.signal }).catch(error => {
        if (!stop.signal.aborted) throw error;
      });
    }
  }
}

qualify().catch(() => {
  // Parsing, runtime, and delivery errors may carry credentials or account IDs.
  console.error("Staging analytics qualification failed");
  process.exitCode = 1;
});
