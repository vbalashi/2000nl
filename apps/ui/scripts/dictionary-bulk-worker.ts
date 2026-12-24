import { statfs } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { dictionaryTranslationWorkerFetch } from "../lib/translation/dictionaryTranslationWorkerTransport";
import {
  executeClaimedDictionaryTranslationJob,
  type DictionaryTranslationJob,
} from "../lib/translation/dictionaryTranslationJobWorker";
import { executeDictionaryTranslationJob } from "../lib/translation/dictionaryTranslationJobExecutor";
import {
  createTranslator,
  loadTranslationConfigFromEnv,
} from "../lib/translation/translationProvider";
import { runBulkTranslationWorker } from "../lib/translation/bulkTranslationWorker";

async function main() {
  const run = process.env.DICTIONARY_BULK_RUN_ID;
  const n = Number(process.env.DICTIONARY_BULK_CONCURRENCY);
  const healthUrl = process.env.DICTIONARY_BULK_HEALTH_URL;
  const dataPath = process.env.DICTIONARY_BULK_DATA_PATH;
  const minFreeText =
    process.env.DICTIONARY_BULK_MIN_FREE_BYTES ?? "5368709120";
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_KEY;
  if (
    !run ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      run,
    ) ||
    !Number.isInteger(n) ||
    n < 10 ||
    n > 20 ||
    !url ||
    !key ||
    !healthUrl ||
    !dataPath ||
    !path.isAbsolute(dataPath) ||
    !/^\d+$/.test(minFreeText) ||
    BigInt(minFreeText) < 2147483648n
  )
    throw new Error("bulk_worker_invalid_configuration");
  createTranslator(loadTranslationConfigFromEnv({ purpose: "dictionary" }));
  const client = createClient(url, key, {
    global: { fetch: dictionaryTranslationWorkerFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const counts = { ready: 0, failed: 0, lease_lost: 0, continued: 0 };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error("bulk_rpc_failed");
    return data;
  };
  const result = await runBulkTranslationWorker<DictionaryTranslationJob>({
    concurrency: n,
    signal: abort.signal,
    claim: async () => {
      const data = await rpc("claim_dictionary_bulk_job_v1", { p_run: run });
      return (Array.isArray(data) ? data[0] : data) ?? null;
    },
    status: async () => await rpc("dictionary_bulk_status_v1", { p_run: run }),
    guard: async () => {
      const fs = await statfs(dataPath, { bigint: true });
      if (fs.bavail * fs.bsize < BigInt(minFreeText)) return false;
      const observation = await rpc("dictionary_bulk_observe_v1", {
        p_run: run,
      });
      if (
        !observation ||
        observation.state !== "running" ||
        typeof observation.foreground_wait_seconds !== "number" ||
        observation.foreground_wait_seconds >= 30
      )
        return false;
      const response = await fetch(healthUrl, {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return false;
      const health = await response.json();
      return (
        health?.status === "ok" &&
        health?.checks?.translationWorker?.status === "ok"
      );
    },
    execute: (job) =>
      executeClaimedDictionaryTranslationJob({
        client,
        job,
        execute: (claimed) => executeDictionaryTranslationJob(client, claimed),
      }),
    pause: async () =>
      (await rpc("dictionary_bulk_set_state_v1", {
        p_run: run,
        p_state: "paused",
      })) === true,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onResult: (r) => {
      counts[r]++;
      console.log(
        JSON.stringify({ event: "dictionary_bulk_progress", ...counts }),
      );
    },
  });
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
  console.log(
    JSON.stringify({
      event: "dictionary_bulk_stopped",
      outcome: result,
      ...counts,
    }),
  );
  if (result === "error") process.exitCode = 1;
}
main().catch(() => {
  console.error(JSON.stringify({ event: "dictionary_bulk_start_failed" }));
  process.exitCode = 1;
});
