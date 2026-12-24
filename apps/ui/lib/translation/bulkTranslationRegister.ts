import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { dictionaryTranslationWorkerFetch } from "./dictionaryTranslationWorkerTransport";
import { dictionaryMeaningTranslationIdentity } from "./dictionaryMeaningTranslationIdentity";
import type { DictionaryLookupPayload } from "../platform/lookupService";
import {
  createTranslator,
  loadTranslationConfigFromEnv,
} from "./translationProvider";
import { runBulkTranslationPool } from "./bulkTranslationPool";

type Item = {
  kind: "stale";
  entry_id: string;
  target_lang: string;
  source_row_revision: string;
  source_content_revision: string;
  cache_updated_at: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex = /^[0-9a-f]{64}$/;
export async function registerBulkChunk(args: string[], signal: AbortSignal) {
  const [file, sha, startText, countText, ...extra] = args;
  const start = Number(startText),
    count = Number(countText);
  const run = process.env.DICTIONARY_BULK_RUN_ID,
    dictionary = process.env.DICTIONARY_BULK_DICTIONARY_ID;
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_KEY;
  if (
    !file ||
    !sha ||
    !hex.test(sha) ||
    !startText ||
    !/^\d+$/.test(startText) ||
    !Number.isSafeInteger(start) ||
    !countText ||
    !/^\d+$/.test(countText) ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 500 ||
    extra.length > 0 ||
    !run ||
    !uuid.test(run) ||
    !dictionary ||
    !uuid.test(dictionary) ||
    !url ||
    !key
  )
    throw Error("bulk_register_configuration");
  const bytes = await readFile(file);
  if (createHash("sha256").update(bytes).digest("hex") !== sha)
    throw Error("bulk_register_manifest_hash");
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (
    manifest.format !== "dictionary-bulk-inventory-v1" ||
    !Array.isArray(manifest.records) ||
    manifest.records.length > 100000
  )
    throw Error("bulk_register_manifest");
  const seen = new Set<string>();
  const allItems: Item[] = manifest.records;
  if (start >= allItems.length) throw Error("bulk_register_offset");
  for (const row of allItems) {
    if (
      !row ||
      row.kind !== "stale" ||
      !uuid.test(row.entry_id) ||
      !/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/.test(row.target_lang) ||
      !hex.test(row.source_row_revision) ||
      !hex.test(row.source_content_revision) ||
      typeof row.cache_updated_at !== "string" ||
      Number.isNaN(Date.parse(row.cache_updated_at))
    )
      throw Error("bulk_register_item");
    const slot = row.entry_id + ":" + row.target_lang;
    if (seen.has(slot)) throw Error("bulk_register_duplicate");
    seen.add(slot);
  }
  const items = allItems.slice(start, start + count);
  const { provider } = createTranslator(
    loadTranslationConfigFromEnv({ purpose: "dictionary" }),
  );
  if (provider !== "openai") throw Error("bulk_register_provider");
  const client = createClient(url, key, {
    global: { fetch: dictionaryTranslationWorkerFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw Error("bulk_register_rpc");
    return data;
  };
  const boundRun = await rpc("dictionary_bulk_counts_v1", { p_run: run });
  if (
    !boundRun ||
    boundRun.state !== "paused" ||
    boundRun.dictionary_id !== dictionary ||
    boundRun.provider !== provider ||
    boundRun.manifest_sha256 !== sha ||
    !Array.isArray(boundRun.target_languages) ||
    items.some((row) => !boundRun.target_languages.includes(row.target_lang))
  )
    throw Error("bulk_register_run_mismatch");
  const counts: Record<string, number> = {
    registered: 0,
    source_changed: 0,
    cache_changed: 0,
    out_of_scope: 0,
    job_exists: 0,
    job_not_queued: 0,
    other_run: 0,
    queue_full: 0,
  };
  const stop = new AbortController();
  const onSignal = () => stop.abort();
  signal.addEventListener("abort", onSignal, { once: true });
  if (signal.aborted) stop.abort();
  const result = await runBulkTranslationPool({
    items,
    concurrency: 2,
    maxFailures: 3,
    signal: stop.signal,
    execute: async (row) => {
      try {
        const source = await rpc("dictionary_translation_source_v1", {
          p_entry_id: row.entry_id,
        });
        if (
          !source?.word?.raw ||
          source.revision !== row.source_row_revision ||
          source.word.dictionary_id !== dictionary
        ) {
          counts.source_changed++;
          return;
        }
        const identity = await dictionaryMeaningTranslationIdentity({
          wordEntryId: row.entry_id,
          word: source.word as DictionaryLookupPayload,
          dbLang: row.target_lang,
          provider,
        });
        if (identity.sourceContentRevision !== row.source_content_revision) {
          counts.source_changed++;
          return;
        }
        const status = await rpc("dictionary_bulk_register_v1", {
          p_run: run,
          p_entry: row.entry_id,
          p_lang: row.target_lang,
          p_row_revision: row.source_row_revision,
          p_cache_updated_at: row.cache_updated_at,
          p_fingerprint: identity.fingerprint,
          p_content_revision: identity.sourceContentRevision,
          p_policy: identity.policyVersion,
          p_provider_revision: identity.providerRevision,
        });
        if (status === "queue_full") {
          counts.queue_full++;
          stop.abort();
        } else if (status === "registered") counts.registered++;
        else if (
          [
            "out_of_scope",
            "source_changed",
            "cache_changed",
            "job_exists",
            "job_not_queued",
            "other_run",
          ].includes(status)
        )
          counts[status]++;
        else throw Error("bulk_register_unexpected_status");
      } finally {
        // Bound read/write pressure on the shared database during registration.
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    },
  });
  signal.removeEventListener("abort", onSignal);
  return {
    start,
    selected: items.length,
    total: allItems.length,
    ...counts,
    failed: result.failed.length,
    deferred: result.deferred.length,
    ok: !(
      result.failed.length ||
      result.deferred.length ||
      counts.queue_full ||
      counts.other_run ||
      counts.job_not_queued
    ),
  };
}
