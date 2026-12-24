import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, writeFile, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { build } from "esbuild";
import { Pool } from "pg";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";
import { getDbUrl, insertWord, runMigrations } from "./dbTestUtils";
const db = getDbUrl();
(db ? describe : describe.skip)(
  "bulk supervisor with real fenced database",
  () => {
    const pool = new Pool({ connectionString: db });
    beforeAll(async () => {
      await runMigrations(pool);
    });
    afterAll(async () => {
      await pool.end();
    });
    test("registers, translates, checkpoints and finishes with real SQL", async () => {
      vi.stubEnv("DICTIONARY_TRANSLATION_PROFILE", "luna6");
      vi.stubEnv("AZURE_OPENAI_GPT6_LUNA_MODEL", "gpt-6-luna");
      const bundle = path.resolve(
        ".next/dictionary-bulk-supervisor-integration-test.cjs",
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
        await mkdtemp(path.join(os.tmpdir(), "bulk-supervisor-db-")),
      );
      const flock = path.join(dir, "flock");
      await writeFile(
        flock,
        `#!/usr/bin/env python3\nimport sys,os,fcntl\na=sys.argv[1:]\nwhile a and a[0].startswith('--'): a.pop(0)\nf=os.open(a.pop(0),os.O_CREAT|os.O_RDWR,0o600)\ntry: fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(1)\nos.set_inheritable(f,True)\nos.execv(a[0],a)\n`,
        { mode: 0o700 },
      );
      const file = path.join(dir, "manifest");
      const records: Record<string, unknown>[] = [];
      const c = await pool.connect();
      const run = randomUUID();
      let dictionary = "";
      try {
        const first = await insertWord(c, `e2e-${randomUUID()}`);
        dictionary = (
          await c.query(
            "insert into dictionaries(language_code,slug,name,kind,visibility) values('nl',$1,'test','curated','system') returning id",
            [randomUUID()],
          )
        ).rows[0].id;
        await c.query("update word_entries set dictionary_id=$2 where id=$1", [
          first,
          dictionary,
        ]);
        for (let i = 0; i < 10; i++) {
          const id =
            i === 0 ? first : await insertWord(c, `e2e-${randomUUID()}`);
          await c.query(
            'update word_entries set dictionary_id=$2,raw=\'{"meanings":[{"definition":"synthetic source"}]}\' where id=$1',
            [id, dictionary],
          );
          const cache = (
            await c.query(
              "insert into word_entry_translations(word_entry_id,target_lang,provider,status,source_content_revision,overlay) values($1,'ru','openai','ready','old','{}') returning updated_at::text t",
              [id],
            )
          ).rows[0].t;
          const source = (
            await c.query(
              "select dictionary_translation_source_v1($1) source",
              [id],
            )
          ).rows[0].source;
          const identity = await dictionaryMeaningTranslationIdentity({
            wordEntryId: id,
            word: source.word,
            dbLang: "ru",
            provider: "openai",
          });
          records.push({
            kind: "stale",
            entry_id: id,
            target_lang: "ru",
            source_row_revision: source.revision,
            source_content_revision: identity.sourceContentRevision,
            cache_updated_at: cache,
          });
        }
        const bytes =
          JSON.stringify({ format: "dictionary-bulk-inventory-v1", records }) +
          "\n";
        const sha = createHash("sha256").update(bytes).digest("hex");
        await writeFile(file, bytes, { mode: 0o600 });
        await c.query("select dictionary_bulk_create_v1($1,$2,$3,$4,$5,$6)", [
          run,
          dictionary,
          ["ru"],
          "openai",
          10,
          sha,
        ]);
        let active = 0,
          peak = 0,
          published = 0;
        let done!: () => void;
        const finished = new Promise<void>((r) => (done = r));
        let releaseProvider!: () => void;
        const allAtProvider = new Promise<void>((resolve) => {
          releaseProvider = resolve;
        });
        const apiPool = new Pool({
          connectionString: db,
          options: "-c role=service_role",
        });
        const server = createServer(async (req, res) => {
          let raw = "";
          for await (const chunk of req) raw += chunk;
          const b = raw ? JSON.parse(raw) : {};
          res.setHeader("content-type", "application/json");
          const reply = (x: unknown) => res.end(JSON.stringify(x));
          try {
            const u = new URL(req.url ?? "/", "http://localhost");
            if (u.pathname === "/api/health")
              return reply({
                status: "ok",
                checks: { translationWorker: { status: "ok" } },
              });
            if (u.pathname.endsWith("/dictionary_bulk_observe_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select dictionary_bulk_observe_v1($1) v",
                    [b.p_run],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/dictionary_bulk_counts_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select dictionary_bulk_counts_v1($1) v",
                    [b.p_run],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/dictionary_bulk_status_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select dictionary_bulk_status_v1($1) v",
                    [b.p_run],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/dictionary_bulk_set_state_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select dictionary_bulk_set_state_v1($1,$2) v",
                    [b.p_run, b.p_state],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/claim_dictionary_bulk_job_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select * from claim_dictionary_bulk_job_v1($1)",
                    [b.p_run],
                  )
                ).rows,
              );
            if (u.pathname.endsWith("/dictionary_bulk_register_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select dictionary_bulk_register_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) v",
                    [
                      b.p_run,
                      b.p_entry,
                      b.p_lang,
                      b.p_row_revision,
                      b.p_cache_updated_at,
                      b.p_fingerprint,
                      b.p_content_revision,
                      b.p_policy,
                      b.p_provider_revision,
                    ],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/dictionary_translation_source_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select dictionary_translation_source_v1($1) v",
                    [b.p_entry_id],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/dictionary_translation_job_parts")) {
              const job = u.searchParams.get("job_id")?.replace(/^eq\./, "");
              return reply(
                (
                  await apiPool.query(
                    "select part_key,part_fingerprint,result from dictionary_translation_job_parts where job_id=$1",
                    [job],
                  )
                ).rows,
              );
            }
            if (
              u.pathname.endsWith("/checkpoint_dictionary_translation_part_v1")
            )
              return reply(
                (
                  await apiPool.query(
                    "select checkpoint_dictionary_translation_part_v1($1,$2,$3,$4,$5,$6) v",
                    [
                      b.p_job_id,
                      b.p_lease_token,
                      b.p_part_key,
                      b.p_part_fingerprint,
                      b.p_result,
                      b.p_continue,
                    ],
                  )
                ).rows[0].v,
              );
            if (u.pathname.endsWith("/heartbeat_dictionary_translation_job_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select heartbeat_dictionary_translation_job_v1($1,$2) v",
                    [b.p_job_id, b.p_lease_token],
                  )
                ).rows[0].v,
              );
            if (
              u.pathname.endsWith("/complete_dictionary_translation_job_v1")
            ) {
              const ok = (
                await apiPool.query(
                  "select complete_dictionary_translation_job_v1($1,$2,$3,$4) v",
                  [b.p_job_id, b.p_lease_token, b.p_overlay, b.p_note],
                )
              ).rows[0].v;
              reply(ok);
              if (ok && ++published === 10) done();
              return;
            }
            if (u.pathname.endsWith("/fail_dictionary_translation_job_v1"))
              return reply(
                (
                  await apiPool.query(
                    "select fail_dictionary_translation_job_v1($1,$2,$3,$4) v",
                    [
                      b.p_job_id,
                      b.p_lease_token,
                      b.p_error_code,
                      b.p_retryable,
                    ],
                  )
                ).rows[0].v,
              );
            if (u.pathname.includes("/chat/completions")) {
              active++;
              peak = Math.max(peak, active);
              if (active === 10) releaseProvider();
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
            res.statusCode = 404;
            reply({ error: "unexpected" });
          } catch {
            res.statusCode = 500;
            reply({ error: "test_database_failure" });
          }
        });
        await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
        const a = server.address();
        if (!a || typeof a === "string") throw Error("server");
        const origin = `http://127.0.0.1:${a.port}`;
        const child = spawn(process.execPath, [bundle, file, sha], {
          cwd: process.cwd(),
          env: {
            NODE_ENV: "test",
            DICTIONARY_BULK_TEST_FLOCK: flock,
            DICTIONARY_BULK_SUPERVISOR_ENABLED: "true",
            DICTIONARY_BULK_DICTIONARY_ID: dictionary,
            DICTIONARY_BULK_CHECKPOINT_DIR: dir,
            DICTIONARY_BULK_RUN_ID: run,
            DICTIONARY_BULK_CONCURRENCY: "10",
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
        const exited = new Promise<number | null>((r) =>
          child.once("close", r),
        );
        let logs = "";
        child.stdout!.on("data", (x) => (logs += x));
        child.stderr!.on("data", (x) => (logs += x));
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            finished,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(Error("test worker timeout " + logs)),
                20000,
              );
            }),
          ]);
          expect(peak).toBe(10);
          expect(published).toBe(10);
          const counts = (
            await c.query("select dictionary_bulk_counts_v1($1) v", [run])
          ).rows[0].v;
          expect(Number(counts.ready)).toBe(10);
          expect(await exited).toBe(0);
          expect(
            (await c.query("select dictionary_bulk_status_v1($1) v", [run]))
              .rows[0].v,
          ).toBe("finished");
          expect(
            JSON.parse(
              await readFile(path.join(dir, "checkpoint.json"), "utf8"),
            ).offset,
          ).toBe(10);
          expect(logs).not.toContain("synthetic-secret");
          expect(logs).not.toContain("synthetic source");
        } finally {
          if (timer) clearTimeout(timer);
          if (child.exitCode === null) child.kill("SIGKILL");
          server.closeAllConnections();
          await new Promise<void>((r) => server.close(() => r()));
          await apiPool.end();
        }
      } finally {
        if (dictionary) {
          await c.query(
            "delete from private.dictionary_bulk_jobs where run_id=$1",
            [run],
          );
          await c.query(
            "delete from dictionary_translation_job_parts where job_id in (select j.id from dictionary_translation_jobs j join word_entries w on w.id=j.word_entry_id where w.dictionary_id=$1)",
            [dictionary],
          );
          await c.query(
            "delete from dictionary_translation_jobs where word_entry_id in (select id from word_entries where dictionary_id=$1)",
            [dictionary],
          );
          await c.query(
            "delete from word_entry_translations where word_entry_id in (select id from word_entries where dictionary_id=$1)",
            [dictionary],
          );
          await c.query("delete from word_entries where dictionary_id=$1", [
            dictionary,
          ]);
          await c.query(
            "delete from private.dictionary_bulk_runs where id=$1",
            [run],
          );
          await c.query("delete from dictionaries where id=$1", [dictionary]);
        }
        c.release();
        await rm(dir, { recursive: true, force: true });
        vi.unstubAllEnvs();
      }
    }, 30000);
  },
);
