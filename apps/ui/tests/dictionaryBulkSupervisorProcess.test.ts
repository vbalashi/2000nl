// @vitest-environment node
import { describe, expect, test, vi } from "vitest";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";

describe("bulk supervisor process", () => {
  test.each([false, true])(
    "supervises and resumes without repeated provider work (interrupted=%s)",
    async (interrupt) => {
      vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", "luna6");
      vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_MODEL", "gpt-6-luna");
      const bundle = path.resolve(
        ".next/dictionary-bulk-supervisor-process-test.cjs",
      );
      await build({
        entryPoints: [path.resolve("scripts/dictionary-bulk-supervisor.ts")],
        outfile: bundle,
        bundle: true,
        platform: "node",
        target: "node22",
        format: "cjs",
      });
      const dir = await realpath(
          await mkdtemp(path.join(os.tmpdir(), "bulk-supervisor-test-")),
        ),
        flock = path.join(dir, "flock"),
        file = path.join(dir, "manifest");
      await writeFile(
        flock,
        `#!/usr/bin/env python3\nimport sys,os,fcntl\na=sys.argv[1:]\nwhile a and a[0].startswith('--'): a.pop(0)\nf=os.open(a.pop(0),os.O_CREAT|os.O_RDWR,0o600)\ntry: fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(1)\nos.set_inheritable(f,True)\nos.execv(a[0],a)\n`,
        { mode: 0o700 },
      );
      const run = randomUUID(),
        dictionary = randomUUID(),
        word = {
          id: randomUUID(),
          dictionary_id: dictionary,
          language_code: "nl",
          headword: "synthetic",
          raw: { meanings: [{ definition: "synthetic source" }] },
        };
      const identity = await dictionaryMeaningTranslationIdentity({
        wordEntryId: word.id,
        word: word as any,
        dbLang: "ru",
        provider: "openai",
      });
      const record = {
        kind: "stale",
        entry_id: word.id,
        target_lang: "ru",
        source_row_revision: "a".repeat(64),
        source_content_revision: identity.sourceContentRevision,
        cache_updated_at: "2026-12-24T00:00:00.123456Z",
      };
      const bytes =
          JSON.stringify({
            format: "dictionary-bulk-inventory-v1",
            records: [record],
          }) + "\n",
        sha = createHash("sha256").update(bytes).digest("hex");
      await writeFile(file, bytes, { mode: 0o600 });
      const job = {
        id: randomUUID(),
        word_entry_id: word.id,
        target_lang: "ru",
        provider: "openai",
        source_fingerprint: identity.fingerprint,
        source_content_revision: identity.sourceContentRevision,
        translation_policy_version: identity.policyVersion,
        provider_revision: identity.providerRevision,
        source_row_revision: record.source_row_revision,
        lease_token: randomUUID(),
        attempt: 1,
        created_at: new Date().toISOString(),
        available_at: new Date().toISOString(),
      };
      let state = "paused",
        queued = 0,
        running = 0,
        ready = 0,
        modelCalls = 0,
        stateChanges = 0;
      let entered!: () => void, release!: () => void, pauseSeen!: () => void;
      const modelEntered = new Promise<void>((r) => {
        entered = r;
      });
      const modelRelease = new Promise<void>((r) => {
        release = r;
      });
      const pausedWhileRunning = new Promise<void>((r) => {
        pauseSeen = r;
      });
      const server = createServer(async (req, res) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const b = raw ? JSON.parse(raw) : {};
        res.setHeader("content-type", "application/json");
        const reply = (x: unknown) => res.end(JSON.stringify(x));
        if (req.url === "/rest/v1/rpc/dictionary_bulk_counts_v1")
          return reply({
            state,
            dictionary_id: dictionary,
            provider: "openai",
            manifest_sha256: sha,
            max_inflight: 10,
            target_languages: ["ru"],
            queued,
            running,
            ready,
            failed: 0,
            superseded: 0,
          });
        if (req.url === "/rest/v1/rpc/dictionary_bulk_status_v1")
          return reply(state);
        if (req.url === "/rest/v1/rpc/dictionary_bulk_set_state_v1") {
          stateChanges++;
          state = b.p_state;
          if (state === "paused" && modelCalls > 0) pauseSeen();
          return reply(true);
        }
        if (req.url === "/rest/v1/rpc/dictionary_translation_source_v1")
          return reply({ word, revision: record.source_row_revision });
        if (req.url === "/rest/v1/rpc/dictionary_bulk_register_v1") {
          if (ready > 0) return reply("cache_changed");
          queued++;
          return reply("registered");
        }
        if (req.url === "/rest/v1/rpc/dictionary_bulk_observe_v1")
          return reply({ state, foreground_wait_seconds: 0 });
        if (req.url === "/api/health?deep=1")
          return reply({
            status: "ok",
            checks: { translationWorker: { status: "ok" } },
          });
        if (req.url === "/rest/v1/rpc/claim_dictionary_bulk_job_v1") {
          if (state !== "running" || !queued) return reply([]);
          queued--;
          running++;
          return reply([job]);
        }
        if (req.url?.startsWith("/rest/v1/dictionary_translation_job_parts"))
          return reply([]);
        if (
          req.url === "/rest/v1/rpc/checkpoint_dictionary_translation_part_v1"
        )
          return reply(true);
        if (req.url === "/rest/v1/rpc/heartbeat_dictionary_translation_job_v1")
          return reply(true);
        if (req.url === "/rest/v1/rpc/complete_dictionary_translation_job_v1") {
          running--;
          ready++;
          return reply(true);
        }
        if (req.url?.includes("/chat/completions")) {
          modelCalls++;
          entered();
          if (interrupt) await modelRelease;
          return reply({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    entryTranslation: {
                      primaryText: "synthetic target",
                      alternativeTexts: [],
                      baseText: "synthetic target",
                      note: null,
                    },
                    contentTranslations: [
                      {
                        fieldId: "definition",
                        text: "translated synthetic meaning",
                      },
                    ],
                  }),
                },
              },
            ],
          });
        }
        res.statusCode = 404;
        reply({ error: "unexpected" });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const a = server.address();
      if (!a || typeof a === "string") throw Error("server");
      const origin = `http://127.0.0.1:${a.port}`;
      let currentChild: ReturnType<typeof spawn>;
      const invoke = async (targetDictionary = dictionary) =>
        new Promise<{ code: number | null; logs: string }>((resolve) => {
          const child = spawn(process.execPath, [bundle, file, sha], {
            cwd: process.cwd(),
            env: {
              NODE_ENV: "test",
              DICTIONARY_BULK_TEST_FLOCK: flock,
              DICTIONARY_BULK_SUPERVISOR_ENABLED: "true",
              DICTIONARY_BULK_RUN_ID: run,
              DICTIONARY_BULK_DICTIONARY_ID: targetDictionary,
              DICTIONARY_BULK_CONCURRENCY: "10",
              DICTIONARY_BULK_HEALTH_URL: origin + "/api/health?deep=1",
              DICTIONARY_BULK_DATA_PATH: process.cwd(),
              DICTIONARY_BULK_CHECKPOINT_DIR: dir,
              DICTIONARY_TRANSLATION_PROFILE: "luna6",
              TRANSLATION_PROVIDER: "openai",
              SUPABASE_URL: origin,
              SUPABASE_SECRET_KEY: "synthetic-secret",
              AZURE_OPENAI_GPT6_LUNA_MODEL: "gpt-6-luna",
              AZURE_OPENAI_GPT6_LUNA_ENDPOINT: origin,
              AZURE_OPENAI_GPT6_LUNA_API_KEY_PRIMARY: "synthetic-key",
              TRANSLATION_PROMPTS_JSON: process.env.TRANSLATION_PROMPTS_JSON,
              TRANSLATION_PROMPTS_DIR: process.env.TRANSLATION_PROMPTS_DIR,
            },
            stdio: ["ignore", "pipe", "pipe"],
          });
          currentChild = child;
          let logs = "";
          child.stdout!.on("data", (x) => (logs += x));
          child.stderr!.on("data", (x) => (logs += x));
          child.once("close", (code) => resolve({ code, logs }));
        });
      try {
        const pending = invoke();
        if (interrupt) {
          await modelEntered;
          const firstChild = currentChild!;
          const competitor = await invoke();
          expect(competitor.code).toBe(1);
          expect(state).toBe("running");
          expect(modelCalls).toBe(1);
          firstChild.kill("SIGTERM");
          await pausedWhileRunning;
          release();
          const stopped = await pending;
          expect(stopped.code, stopped.logs).toBe(1);
          expect(state).toBe("paused");
          await expect(
            readFile(path.join(dir, "checkpoint.json"), "utf8"),
          ).rejects.toThrow();
        }
        const first = interrupt ? await invoke() : await pending;
        expect(first.code, first.logs).toBe(0);
        expect(state).toBe("finished");
        expect(modelCalls).toBe(1);
        const checkpoint = JSON.parse(
          await readFile(path.join(dir, "checkpoint.json"), "utf8"),
        );
        expect(checkpoint.offset).toBe(1);
        expect(checkpoint.manifest).toBe(sha);
        const resumed = await invoke();
        expect(resumed.code, resumed.logs).toBe(0);
        expect(modelCalls).toBe(1);
        const previousChanges = stateChanges;
        const wrongBinding = await invoke(randomUUID());
        expect(wrongBinding.code).toBe(1);
        expect(stateChanges).toBe(previousChanges);
        expect(first.logs).not.toContain("synthetic-secret");
        expect(first.logs).not.toContain("synthetic source");
      } finally {
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
        await rm(dir, { recursive: true, force: true });
        vi.unstubAllEnvs();
      }
    },
    30000,
  );
});
