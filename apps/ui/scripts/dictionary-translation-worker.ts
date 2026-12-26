import { runDictionaryTranslationDispatcher } from "../lib/translation/dictionaryTranslationDispatcher";
import { dictionaryTranslationWorkerFetch } from "../lib/translation/dictionaryTranslationWorkerTransport";
import { createClient } from "@supabase/supabase-js";
import {
  executeClaimedDictionaryTranslationJob,
  type DictionaryTranslationJob,
} from "../lib/translation/dictionaryTranslationJobWorker";
import { executeDictionaryTranslationJob } from "../lib/translation/dictionaryTranslationJobExecutor";
import { createTranslator, loadTranslationConfigFromEnv } from "../lib/translation/translationProvider";
import { checkDictionaryTranslationWorkerHealth, recordDictionaryTranslationWorkerHealth } from "../lib/translation/dictionaryTranslationWorkerHealth";

const shutdown = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => shutdown.abort());

async function main() {
  if (process.argv.includes("--healthcheck")) {
    const health = await checkDictionaryTranslationWorkerHealth();
    process.exitCode = health.status === "ok" ? 0 : 1;
    return;
  }
  if (process.env.DICTIONARY_TRANSLATION_JOBS_ENABLED !== "true") {
    throw new Error("translation_worker_not_enabled");
  }
  const configuredSlots = process.env.DICTIONARY_TRANSLATION_WORKER_CONCURRENCY ?? "2";
  if (!/^([2-9]|1[0-9]|20)$/.test(configuredSlots)) {
    throw new Error("translation_worker_invalid_concurrency");
  }
  const concurrency = Number(configuredSlots);
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("translation_worker_not_configured");
  createTranslator(loadTranslationConfigFromEnv({ purpose: "dictionary" }));
  const client = createClient(url, key, {
    global: { fetch: dictionaryTranslationWorkerFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  console.log(
    JSON.stringify({
      event: "translation_worker_started",
      commit: process.env.NEXT_PUBLIC_APP_COMMIT ?? null,
      concurrency,
    }),
  );
  await runDictionaryTranslationDispatcher({
    concurrency,
    signal: shutdown.signal,
    claim: async () => {
      const { data, error } = await client.rpc("claim_dictionary_translation_job_v1");
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as DictionaryTranslationJob | undefined;
    },
    recordHealth: recordDictionaryTranslationWorkerHealth,
    execute: (job) =>
      executeClaimedDictionaryTranslationJob({
        client,
        job,
        execute: (claimed) => executeDictionaryTranslationJob(client, claimed),
        metric: (event) => console.log(JSON.stringify(event)),
        onLeaseRenewed: recordDictionaryTranslationWorkerHealth,
      }),
    // No raw DB/provider error, credentials or source text enter process logs.
    onError: () => console.error(JSON.stringify({ event: "translation_worker_iteration_failed" })),
  });
  console.log(JSON.stringify({ event: "translation_worker_stopped" }));
}
main().catch(() => {
  console.error(JSON.stringify({ event: "translation_worker_start_failed" }));
  process.exitCode = 1;
});
