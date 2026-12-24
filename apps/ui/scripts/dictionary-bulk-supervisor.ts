import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { dictionaryTranslationWorkerFetch } from "../lib/translation/dictionaryTranslationWorkerTransport";
import { registerBulkChunk } from "../lib/translation/bulkTranslationRegister";
import { runBulkWorker } from "../lib/translation/bulkTranslationWorkerMain";
import { superviseBulkTranslation } from "../lib/translation/bulkTranslationSupervisor";
import {
  assertCheckpointDirectory,
  readBulkCheckpoint,
  writeBulkCheckpoint,
} from "../lib/translation/bulkTranslationCheckpoint";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex = /^[0-9a-f]{64}$/;
async function main() {
  const locked = process.argv[2] === "--locked";
  const args = process.argv.slice(locked ? 3 : 2);
  const [file, sha] = args;
  const run = process.env.DICTIONARY_BULK_RUN_ID,
    dictionary = process.env.DICTIONARY_BULK_DICTIONARY_ID;
  const dir = process.env.DICTIONARY_BULK_CHECKPOINT_DIR,
    n = Number(process.env.DICTIONARY_BULK_CONCURRENCY);
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_KEY;
  if (
    process.env.DICTIONARY_BULK_SUPERVISOR_ENABLED !== "true" ||
    args.length !== 2 ||
    !file ||
    !sha ||
    !hex.test(sha) ||
    !run ||
    !uuid.test(run) ||
    !dictionary ||
    !uuid.test(dictionary) ||
    !dir ||
    !url ||
    !key ||
    !Number.isInteger(n) ||
    n < 10 ||
    n > 20
  )
    throw Error("bulk_supervisor_configuration");
  await assertCheckpointDirectory(dir);
  const lock = path.join(dir, "supervisor.lock");
  const flockBin =
    process.env.NODE_ENV === "test" && process.env.DICTIONARY_BULK_TEST_FLOCK
      ? process.env.DICTIONARY_BULK_TEST_FLOCK
      : "/usr/bin/flock";
  process.umask(0o077);
  if (!locked) {
    const child = spawn(
      flockBin,
      [
        "--nonblock",
        "--no-fork",
        lock,
        process.execPath,
        process.argv[1],
        "--locked",
        ...args,
      ],
      { stdio: "inherit", env: process.env },
    );
    const forward = (signal: NodeJS.Signals) => child.kill(signal);
    const stop = () => forward("SIGTERM");
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    const result = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    if (result !== 0) throw Error("bulk_supervisor_lock_or_child");
    return;
  }
  // An independent open must fail while this process holds the inherited flock.
  const probe = spawnSync(flockBin, ["--nonblock", lock, "/usr/bin/true"], {
    stdio: "ignore",
  });
  if (probe.status !== 1) throw Error("bulk_supervisor_lock_missing");
  const bytes = await readFile(file);
  if (createHash("sha256").update(bytes).digest("hex") !== sha)
    throw Error("bulk_supervisor_manifest_hash");
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (
    manifest.format !== "dictionary-bulk-inventory-v1" ||
    !Array.isArray(manifest.records) ||
    manifest.records.length < 1 ||
    manifest.records.length > 100000
  )
    throw Error("bulk_supervisor_manifest");
  const binding = {
    run,
    manifest: sha,
    total: manifest.records.length,
    chunkSize: 500,
  };
  const checkpoint = path.join(dir, "checkpoint.json");
  const start = await readBulkCheckpoint(checkpoint, binding);
  const client = createClient(url, key, {
    global: { fetch: dictionaryTranslationWorkerFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const rpc = async (name: string, params: Record<string, unknown>) => {
    const { data, error } = await client.rpc(name, params);
    if (error) throw Error("bulk_supervisor_rpc");
    return data;
  };
  const counts = async () => {
    const v = await rpc("dictionary_bulk_counts_v1", { p_run: run });
    if (
      !v ||
      v.dictionary_id !== dictionary ||
      v.provider !== "openai" ||
      v.manifest_sha256 !== sha ||
      v.max_inflight !== n ||
      !["running", "paused", "finished"].includes(v.state) ||
      !Number.isSafeInteger(v.queued) ||
      !Number.isSafeInteger(v.running) ||
      !Number.isSafeInteger(v.failed) ||
      v.queued < 0 ||
      v.running < 0 ||
      v.failed < 0
    )
      throw Error("bulk_supervisor_binding");
    return v;
  };
  const state = async (value: "running" | "paused" | "finished") => {
    if (
      (await rpc("dictionary_bulk_set_state_v1", {
        p_run: run,
        p_state: value,
      })) !== true
    )
      throw Error("bulk_supervisor_state");
  };
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let bound = false;
  try {
    let initial = await counts();
    bound = initial.state !== "finished";
    if (initial.state === "finished") {
      if (
        start !== binding.total ||
        initial.queued !== 0 ||
        initial.running !== 0 ||
        initial.failed !== 0
      )
        throw Error("bulk_supervisor_finished_early");
      return;
    }
    if (initial.state === "running") await state("paused");
    // Previously claimed leases must drain or expire before registration resumes.
    const deadline = Date.now() + 270000;
    while ((initial = await counts()).running > 0) {
      if (controller.signal.aborted || Date.now() >= deadline)
        throw Error("bulk_supervisor_recovery_wait");
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (initial.failed > 0) throw Error("bulk_supervisor_existing_failures");
    await superviseBulkTranslation({
      total: binding.total,
      start,
      chunkSize: binding.chunkSize,
      signal: controller.signal,
      register: async (offset, count) => {
        const result = await registerBulkChunk(
          [file, sha, String(offset), String(count)],
          controller.signal,
        );
        console.log(
          JSON.stringify({ event: "bulk_supervisor_registered", ...result }),
        );
        if (!result.ok) throw Error("bulk_supervisor_registration");
      },
      activate: async () => state("running"),
      work: async () => {
        const result = await runBulkWorker(controller.signal);
        if (result !== "paused") throw Error("bulk_supervisor_worker");
      },
      confirmDrained: async () => {
        const v = await counts();
        return (
          v.state === "paused" &&
          v.queued === 0 &&
          v.running === 0 &&
          v.failed === 0
        );
      },
      checkpoint: async (offset) => {
        await writeBulkCheckpoint(checkpoint, binding, offset);
        console.log(
          JSON.stringify({
            event: "bulk_supervisor_checkpoint",
            offset,
            total: binding.total,
          }),
        );
      },
    });
    if (controller.signal.aborted) throw Error("bulk_supervisor_stopped");
    await state("finished");
    console.log(
      JSON.stringify({
        event: "bulk_supervisor_finished",
        total: binding.total,
      }),
    );
  } catch (error) {
    if (bound) {
      try {
        await state("paused");
      } catch {
        console.error(
          JSON.stringify({ event: "bulk_supervisor_pause_unconfirmed" }),
        );
      }
    }
    throw error;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
main().catch(() => {
  console.error(JSON.stringify({ event: "bulk_supervisor_failed" }));
  process.exitCode = 1;
});
