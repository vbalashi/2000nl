// @vitest-environment node
import { describe, expect, test, vi } from "vitest";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";

describe("bulk registration process", () => {
  test("pins manifest bytes, recalculates identity, and registers unchanged sources", async () => {
    vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", "luna6");
    vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_MODEL", "gpt-6-luna");
    const bundle = path.resolve(
      ".next/dictionary-bulk-register-process-test.cjs",
    );
    await build({
      entryPoints: [path.resolve("scripts/dictionary-bulk-register.ts")],
      outfile: bundle,
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
    });
    const dictionary = randomUUID(),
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
    const row = {
      kind: "stale",
      entry_id: word.id,
      target_lang: "ru",
      source_row_revision: "a".repeat(64),
      source_content_revision: identity.sourceContentRevision,
      cache_updated_at: "2026-12-24T00:00:00.123456Z",
    };
    const data =
        JSON.stringify({
          format: "dictionary-bulk-inventory-v1",
          records: [row],
        }) + "\n",
      sha = createHash("sha256").update(data).digest("hex");
    const dir = await mkdtemp(path.join(os.tmpdir(), "bulk-register-test-")),
      file = path.join(dir, "manifest");
    await writeFile(file, data, { mode: 0o600 });
    const requests: { url: string | undefined; body: any }[] = [];
    let boundManifest = sha;
    const server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      requests.push({ url: req.url, body: JSON.parse(raw || "{}") });
      res.setHeader("content-type", "application/json");
      if (req.url === "/rest/v1/rpc/dictionary_bulk_counts_v1")
        return res.end(
          JSON.stringify({
            state: "paused",
            dictionary_id: dictionary,
            provider: "openai",
            manifest_sha256: boundManifest,
            target_languages: ["ru"],
          }),
        );
      if (req.url === "/rest/v1/rpc/dictionary_translation_source_v1")
        return res.end(
          JSON.stringify({ word, revision: row.source_row_revision }),
        );
      if (req.url === "/rest/v1/rpc/dictionary_bulk_register_v1")
        return res.end(JSON.stringify("registered"));
      res.statusCode = 404;
      res.end("{}");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("server");
    const origin = `http://127.0.0.1:${address.port}`;
    const run = async (hash: string) =>
      new Promise<{ code: number | null; logs: string }>((resolve) => {
        const child = spawn(process.execPath, [bundle, file, hash, "0", "1"], {
          cwd: process.cwd(),
          env: {
            NODE_ENV: "test",
            DICTIONARY_BULK_RUN_ID: randomUUID(),
            DICTIONARY_BULK_DICTIONARY_ID: dictionary,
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
        child.on("close", (code) => resolve({ code, logs }));
      });
    try {
      const wrong = await run("b".repeat(64));
      expect(wrong.code).toBe(1);
      expect(requests).toHaveLength(0);
      boundManifest = "0".repeat(64);
      const mismatchedRun = await run(sha);
      expect(mismatchedRun.code).toBe(1);
      expect(requests.map((r) => r.url)).toEqual([
        "/rest/v1/rpc/dictionary_bulk_counts_v1",
      ]);
      requests.length = 0;
      boundManifest = sha;
      const right = await run(sha);
      expect(right.code).toBe(0);
      const reg = requests.filter(
        (r) => r.url === "/rest/v1/rpc/dictionary_bulk_register_v1",
      );
      expect(reg).toHaveLength(1);
      expect(reg[0].body.p_fingerprint).toBe(identity.fingerprint);
      expect(reg[0].body.p_cache_updated_at).toBe(row.cache_updated_at);
      expect(right.logs).not.toContain("synthetic source");
      expect(right.logs).not.toContain("synthetic-secret");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await rm(dir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  }, 20000);
});
