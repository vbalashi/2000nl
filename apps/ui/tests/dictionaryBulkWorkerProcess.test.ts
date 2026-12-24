// @vitest-environment node
import { describe, expect, test, vi } from "vitest";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { build } from "esbuild";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";

describe("bulk worker process", () => {
  test.each([10, 20])(
    "runs %i provider calls, publishes through leases, and pauses on shutdown",
    async (concurrency) => {
      vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", "luna6");
      vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_MODEL", "gpt-6-luna");
      const bundle = path.resolve(
        ".next/dictionary-bulk-worker-process-test.cjs",
      );
      await build({
        entryPoints: [path.resolve("scripts/dictionary-bulk-worker.ts")],
        outfile: bundle,
        bundle: true,
        platform: "node",
        target: "node22",
        format: "cjs",
      });
      const word = {
        id: randomUUID(),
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
      const base = {
        word_entry_id: word.id,
        target_lang: "ru",
        provider: "openai",
        source_fingerprint: identity.fingerprint,
        source_content_revision: identity.sourceContentRevision,
        translation_policy_version: identity.policyVersion,
        provider_revision: identity.providerRevision,
        source_row_revision: "a".repeat(64),
        created_at: new Date().toISOString(),
        available_at: new Date().toISOString(),
      };
      const jobs = Array.from({ length: concurrency }, () => ({
        ...base,
        id: randomUUID(),
        lease_token: randomUUID(),
        attempt: 1,
      }));
      let active = 0,
        peak = 0,
        published = 0,
        paused = false;
      let done!: () => void;
      const finished = new Promise<void>((r) => (done = r));
      let releaseProvider!: () => void;
      const allAtProvider = new Promise<void>((resolve) => {
        releaseProvider = resolve;
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const server = createServer(async (req, res) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        res.setHeader("content-type", "application/json");
        const reply = (x: unknown) => res.end(JSON.stringify(x));
        if (req.url === "/api/health?deep=1")
          return reply({
            status: "ok",
            checks: { translationWorker: { status: "ok" } },
          });
        if (req.url === "/rest/v1/rpc/dictionary_bulk_observe_v1")
          return reply({ state: "running", foreground_wait_seconds: 0 });
        if (req.url === "/rest/v1/rpc/claim_dictionary_bulk_job_v1")
          return reply(jobs.length ? [jobs.shift()] : []);
        if (req.url === "/rest/v1/rpc/dictionary_bulk_counts_v1")
          return reply({
            state: paused ? "paused" : "running",
            queued: 0,
            running: 1,
          });
        if (req.url === "/rest/v1/rpc/dictionary_bulk_status_v1")
          return reply(paused ? "paused" : "running");
        if (req.url === "/rest/v1/rpc/dictionary_bulk_set_state_v1") {
          paused = true;
          return reply(true);
        }
        if (req.url === "/rest/v1/rpc/dictionary_translation_source_v1")
          return reply({ word, revision: base.source_row_revision });
        if (req.url?.startsWith("/rest/v1/dictionary_translation_job_parts"))
          return reply([]);
        if (
          req.url === "/rest/v1/rpc/checkpoint_dictionary_translation_part_v1"
        )
          return reply(true);
        if (req.url?.includes("/chat/completions")) {
          active++;
          peak = Math.max(peak, active);
          if (active === concurrency) releaseProvider();
          await allAtProvider;
          active--;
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
        if (req.url === "/rest/v1/rpc/complete_dictionary_translation_job_v1") {
          published++;
          reply(true);
          if (published === concurrency) done();
          return;
        }
        if (req.url === "/rest/v1/rpc/heartbeat_dictionary_translation_job_v1")
          return reply(true);
        if (req.url === "/rest/v1/rpc/fail_dictionary_translation_job_v1")
          return reply(true);
        res.statusCode = 404;
        reply({ error: "unexpected" });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const address = server.address();
      if (!address || typeof address === "string") throw Error("server");
      const origin = `http://127.0.0.1:${address.port}`;
      const child = spawn(process.execPath, [bundle], {
        cwd: process.cwd(),
        env: {
          NODE_ENV: "test",
          DICTIONARY_BULK_RUN_ID: randomUUID(),
          DICTIONARY_BULK_CONCURRENCY: String(concurrency),
          DICTIONARY_BULK_HEALTH_URL: origin + "/api/health?deep=1",
          DICTIONARY_BULK_DATA_PATH: process.cwd(),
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
      let logs = "";
      child.stdout!.on("data", (x) => (logs += x));
      child.stderr!.on("data", (x) => (logs += x));
      try {
        await Promise.race([
          finished,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error("timeout: " + logs)), 12000);
          }),
        ]);
        expect(peak).toBe(concurrency);
        expect(published).toBe(concurrency);
        const exit = new Promise<number | null>((r) => child.once("close", r));
        child.kill("SIGTERM");
        expect(await exit).toBe(0);
        expect(paused).toBe(true);
        expect(logs).not.toContain("synthetic-secret");
        expect(logs).not.toContain("synthetic source");
      } finally {
        if (timer) clearTimeout(timer);
        if (child.exitCode === null) child.kill("SIGKILL");
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
        vi.unstubAllEnvs();
      }
    },
    20000,
  );
  test("low disk space pauses before claiming work", async () => {
    const bundle = path.resolve(
      ".next/dictionary-bulk-worker-process-test.cjs",
    );
    await build({
      entryPoints: [path.resolve("scripts/dictionary-bulk-worker.ts")],
      outfile: bundle,
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
    });
    const paths: string[] = [];
    const server = createServer(async (req, res) => {
      for await (const _ of req) {
      }
      paths.push(req.url ?? "");
      res.setHeader("content-type", "application/json");
      res.end("true");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const a = server.address();
    if (!a || typeof a === "string") throw Error("server");
    const origin = `http://127.0.0.1:${a.port}`;
    try {
      const child = spawn(process.execPath, [bundle], {
        cwd: process.cwd(),
        env: {
          NODE_ENV: "test",
          DICTIONARY_BULK_RUN_ID: randomUUID(),
          DICTIONARY_BULK_CONCURRENCY: "10",
          DICTIONARY_BULK_HEALTH_URL: origin + "/health",
          DICTIONARY_BULK_DATA_PATH: process.cwd(),
          DICTIONARY_BULK_MIN_FREE_BYTES: "999999999999999999999999",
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
        stdio: "ignore",
      });
      expect(
        await new Promise<number | null>((r) => child.once("close", r)),
      ).toBe(1);
      expect(
        paths.filter((p) => p === "/rest/v1/rpc/dictionary_bulk_set_state_v1"),
      ).toHaveLength(1);
      expect(paths).not.toContain("/rest/v1/rpc/claim_dictionary_bulk_job_v1");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  }, 20000);
});
