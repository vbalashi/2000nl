import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  getDbUrl,
  insertWord,
  runMigrations,
  withTransaction,
} from "./dbTestUtils";
const url = getDbUrl();
const suite = url ? describe : describe.skip;
suite("bounded dictionary bulk queue", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(async () => {
    await runMigrations(pool);
  });
  afterAll(async () => {
    await pool.end();
  });
  async function setup(c: PoolClient, limit = 10) {
    const id = await insertWord(c, `bulk-${randomUUID()}`);
    const d = (
      await c.query(
        "insert into dictionaries(language_code,slug,name,kind,visibility) values('nl',$1,'test','curated','system') returning id",
        [randomUUID()],
      )
    ).rows[0].id;
    await c.query("update word_entries set dictionary_id=$2 where id=$1", [
      id,
      d,
    ]);
    const run = randomUUID();
    await c.query("select dictionary_bulk_create_v1($1,$2,$3,$4,$5,$6)", [
      run,
      d,
      ["en", "ru"],
      "openai",
      limit,
      "a".repeat(64),
    ]);
    return { id, d, run };
  }
  async function add(c: PoolClient, run: string, entry: string) {
    const row = (
      await c.query(
        "select dictionary_translation_source_v1($1)->>'revision' revision",
        [entry],
      )
    ).rows[0];
    const time = (
      await c.query(
        "insert into word_entry_translations(word_entry_id,target_lang,provider,status,source_content_revision,overlay) values($1,'ru','openai','ready','old','{}') returning updated_at::text as updated_at",
        [entry],
      )
    ).rows[0].updated_at;
    return (
      await c.query(
        "select dictionary_bulk_register_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
        [
          run,
          entry,
          "ru",
          row.revision,
          time,
          "fingerprint",
          "new",
          "policy",
          "provider",
        ],
      )
    ).rows[0].result;
  }
  test("ten bulk leases leave two foreground slots and a paused backlog does not run", async () => {
    await withTransaction(pool, async (c) => {
      const { id, d, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      for (let i = 0; i < 10; i++) {
        const w = await insertWord(c, `bulk-${randomUUID()}`);
        await c.query("update word_entries set dictionary_id=$2 where id=$1", [
          w,
          d,
        ]);
        expect(await add(c, run, w)).toBe("registered");
      }
      expect(
        (await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run]))
          .rows,
      ).toHaveLength(0);
      expect(
        (await c.query("select * from claim_dictionary_translation_job_v1()"))
          .rows,
      ).toHaveLength(0);
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      const beforeClaims = (
        await c.query("select dictionary_bulk_counts_v1($1) result", [run])
      ).rows[0].result;
      expect(beforeClaims).toMatchObject({
        state: "running",
        queued: 11,
        running: 0,
        ready: 0,
      });
      for (let i = 0; i < 10; i++)
        expect(
          (
            await c.query("select * from claim_dictionary_bulk_job_v1($1)", [
              run,
            ])
          ).rows,
        ).toHaveLength(1);
      expect(
        (await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run]))
          .rows,
      ).toHaveLength(0);
      for (let i = 0; i < 2; i++) {
        const w = await insertWord(c, `foreground-${randomUUID()}`);
        await c.query(
          "select * from enqueue_dictionary_translation_job_v1($1,'en','openai',$2,'source','policy','provider',10,false)",
          [w, randomUUID()],
        );
      }
      expect(
        (await c.query("select * from claim_dictionary_translation_job_v1()"))
          .rows,
      ).toHaveLength(1);
      expect(
        (await c.query("select * from claim_dictionary_translation_job_v1()"))
          .rows,
      ).toHaveLength(1);
      expect(
        (await c.query("select * from claim_dictionary_translation_job_v1()"))
          .rows,
      ).toHaveLength(0);
      expect(
        (
          await c.query(
            "select dictionary_bulk_set_state_v1($1,'finished') result",
            [run],
          )
        ).rows[0].result,
      ).toBe(false);
      await c.query("select dictionary_bulk_set_state_v1($1,'paused')", [run]);
      await c.query(
        "update dictionary_translation_jobs set status='queued',lease_token=null,lease_expires_at=null where word_entry_id=$1",
        [id],
      );
      expect(
        (await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run]))
          .rows,
      ).toHaveLength(0);
    });
  });
  test("source changes and a newly refreshed cache cannot register stale work", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      const source = (
        await c.query(
          "select dictionary_translation_source_v1($1)->>'revision' revision",
          [id],
        )
      ).rows[0].revision;
      const time = (
        await c.query(
          "insert into word_entry_translations(word_entry_id,target_lang,provider,status,source_content_revision,overlay) values($1,'ru','openai','ready','old','{}') returning updated_at::text as updated_at",
          [id],
        )
      ).rows[0].updated_at;
      const args = [
        run,
        id,
        "ru",
        source,
        time,
        "fingerprint",
        "new",
        "policy",
        "provider",
      ];
      await c.query(
        "update word_entries set headword=headword||'x' where id=$1",
        [id],
      );
      expect(
        (
          await c.query(
            "select dictionary_bulk_register_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
            args,
          )
        ).rows[0].result,
      ).toBe("source_changed");
      args[3] = (
        await c.query(
          "select dictionary_translation_source_v1($1)->>'revision' revision",
          [id],
        )
      ).rows[0].revision;
      await c.query(
        "update word_entry_translations set updated_at=updated_at+interval '1 second' where word_entry_id=$1",
        [id],
      );
      expect(
        (
          await c.query(
            "select dictionary_bulk_register_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
            args,
          )
        ).rows[0].result,
      ).toBe("cache_changed");
    });
  });
  test("a paused bulk job promoted by a user is claimable as foreground", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      const j = (
        await c.query(
          "select * from enqueue_dictionary_translation_job_v1($1,'ru','openai','fingerprint','new','policy','provider',10,false)",
          [id],
        )
      ).rows[0];
      expect(j.priority).toBe(10);
      const claimed = (
        await c.query("select * from claim_dictionary_translation_job_v1()")
      ).rows[0];
      expect(claimed.id).toBe(j.id);
    });
  });
  test("bulk queue access is restricted to service role", async () => {
    await withTransaction(pool, async (c) => {
      const r = (
        await c.query(
          `select has_function_privilege('authenticated','public.claim_dictionary_bulk_job_v1(uuid)','execute') a, has_function_privilege('service_role','public.claim_dictionary_bulk_job_v1(uuid)','execute') s, has_table_privilege('service_role','private.dictionary_bulk_jobs','select') t`,
        )
      ).rows[0];
      expect(r).toEqual({ a: false, s: true, t: false });
    });
  });

  test("a cache update during provider work fences the bulk publication", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      const job = (
        await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run])
      ).rows[0];
      await c.query(
        "update word_entry_translations set overlay='{\"headword\":\"newer\"}',updated_at=clock_timestamp()+interval '1 second' where word_entry_id=$1",
        [id],
      );
      const ok = (
        await c.query(
          'select complete_dictionary_translation_job_v1($1,$2,\'{"headword":"bulk"}\',null) result',
          [job.id, job.lease_token],
        )
      ).rows[0].result;
      expect(ok).toBe(false);
      expect(
        (
          await c.query(
            "select overlay from word_entry_translations where word_entry_id=$1",
            [id],
          )
        ).rows[0].overlay.headword,
      ).toBe("newer");
      expect(
        (
          await c.query(
            "select status from dictionary_translation_jobs where id=$1",
            [job.id],
          )
        ).rows[0].status,
      ).toBe("superseded");
    });
  });

  test("a previously completed job can be safely refreshed again with the new cache timestamp", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      const job = (
        await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run])
      ).rows[0];
      expect(
        (
          await c.query(
            "select complete_dictionary_translation_job_v1($1,$2,'{}',null) result",
            [job.id, job.lease_token],
          )
        ).rows[0].result,
      ).toBe(true);
      await c.query("select dictionary_bulk_set_state_v1($1,'paused')", [run]);
      const cache = (
        await c.query(
          "update word_entry_translations set source_content_revision='older',updated_at=clock_timestamp()+interval '1 second' where word_entry_id=$1 returning updated_at::text as t",
          [id],
        )
      ).rows[0];
      const source = (
        await c.query(
          "select dictionary_translation_source_v1($1)->>'revision' revision",
          [id],
        )
      ).rows[0].revision;
      const result = (
        await c.query(
          "select dictionary_bulk_register_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            run,
            id,
            "ru",
            source,
            cache.t,
            "fingerprint",
            "new",
            "policy",
            "provider",
          ],
        )
      ).rows[0].result;
      expect(result).toBe("registered");
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      const next = (
        await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run])
      ).rows[0];
      expect(next.id).toBe(job.id);
      expect(
        (
          await c.query(
            "select complete_dictionary_translation_job_v1($1,$2,'{}',null) result",
            [next.id, next.lease_token],
          )
        ).rows[0].result,
      ).toBe(true);
    });
  });

  test("parallel claimers cannot exceed the database limit or claim a lease twice", async () => {
    const c = await pool.connect();
    let run = "",
      dictionary = "";
    try {
      await c.query("begin");
      const fixture = await setup(c);
      run = fixture.run;
      dictionary = fixture.d;
      expect(await add(c, run, fixture.id)).toBe("registered");
      for (let i = 0; i < 24; i++) {
        const w = await insertWord(c, `race-${randomUUID()}`);
        await c.query("update word_entries set dictionary_id=$2 where id=$1", [
          w,
          dictionary,
        ]);
        expect(await add(c, run, w)).toBe("registered");
      }
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      await c.query("commit");
      const claims = await Promise.all(
        Array.from({ length: 25 }, () =>
          pool.query("select * from claim_dictionary_bulk_job_v1($1)", [run]),
        ),
      );
      const jobs = claims.flatMap((r) => r.rows);
      expect(jobs).toHaveLength(10);
      expect(new Set(jobs.map((j) => j.id)).size).toBe(10);
      const n = (
        await pool.query(
          "select count(*)::int n from dictionary_translation_jobs j join private.dictionary_bulk_jobs b on b.job_id=j.id where b.run_id=$1 and j.status='running'",
          [run],
        )
      ).rows[0].n;
      expect(n).toBe(10);
    } finally {
      try {
        await c.query("rollback");
      } catch {}
      if (run) {
        await c.query(
          "delete from private.dictionary_bulk_jobs where run_id=$1",
          [run],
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
        await c.query("delete from private.dictionary_bulk_runs where id=$1", [
          run,
        ]);
        await c.query("delete from dictionaries where id=$1", [dictionary]);
      }
      c.release();
    }
  }, 20000);

  test("a completed run never strands a later ordinary refresh of the same job", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      const first = (
        await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run])
      ).rows[0];
      expect(
        (
          await c.query(
            "select complete_dictionary_translation_job_v1($1,$2,'{}',null) result",
            [first.id, first.lease_token],
          )
        ).rows[0].result,
      ).toBe(true);
      expect(
        (
          await c.query(
            "select dictionary_bulk_set_state_v1($1,'finished') result",
            [run],
          )
        ).rows[0].result,
      ).toBe(true);
      const t = (
        await c.query(
          "select updated_at::text t from word_entry_translations where word_entry_id=$1",
          [id],
        )
      ).rows[0].t;
      const refresh = (
        await c.query(
          "select * from enqueue_dictionary_translation_job_v1($1,'ru','openai','fingerprint','new','policy','provider',0,false,true,$2)",
          [id, t],
        )
      ).rows[0];
      expect(refresh.status).toBe("queued");
      const second = (
        await c.query("select * from claim_dictionary_translation_job_v1()")
      ).rows[0];
      expect(second.id).toBe(first.id);
      expect(
        (
          await c.query(
            "select complete_dictionary_translation_job_v1($1,$2,'{}',null) result",
            [second.id, second.lease_token],
          )
        ).rows[0].result,
      ).toBe(true);
    });
  });

  test("twenty bulk leases stay bounded and expose foreground waiting age", async () => {
    await withTransaction(pool, async (c) => {
      const { id, d, run } = await setup(c, 20);
      expect(await add(c, run, id)).toBe("registered");
      for (let i = 0; i < 20; i++) {
        const w = await insertWord(c, `bulk20-${randomUUID()}`);
        await c.query("update word_entries set dictionary_id=$2 where id=$1", [
          w,
          d,
        ]);
        expect(await add(c, run, w)).toBe("registered");
      }
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      for (let i = 0; i < 20; i++)
        expect(
          (
            await c.query("select * from claim_dictionary_bulk_job_v1($1)", [
              run,
            ])
          ).rows,
        ).toHaveLength(1);
      expect(
        (await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run]))
          .rows,
      ).toHaveLength(0);
      const user = await insertWord(c, `fg-${randomUUID()}`);
      const j = (
        await c.query(
          "select * from enqueue_dictionary_translation_job_v1($1,'en','openai',$2,'source','policy','provider',10,false)",
          [user, randomUUID()],
        )
      ).rows[0];
      await c.query(
        "update dictionary_translation_jobs set available_at=clock_timestamp()-interval '31 seconds' where id=$1",
        [j.id],
      );
      const observation = (
        await c.query("select dictionary_bulk_observe_v1($1) result", [run])
      ).rows[0].result;
      expect(observation.state).toBe("running");
      expect(
        Number(observation.foreground_wait_seconds),
      ).toBeGreaterThanOrEqual(30);
    });
  });
  test("cancel preserves caches and user-promoted queued work", async () => {
    await withTransaction(pool, async (c) => {
      const { id, d, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      const user = await insertWord(c, `cancel-${randomUUID()}`);
      await c.query("update word_entries set dictionary_id=$2 where id=$1", [
        user,
        d,
      ]);
      expect(await add(c, run, user)).toBe("registered");
      await c.query(
        "select * from enqueue_dictionary_translation_job_v1($1,'ru','openai','fingerprint','new','policy','provider',10,false)",
        [user],
      );
      expect(
        (await c.query("select dictionary_bulk_cancel_v1($1) result", [run]))
          .rows[0].result,
      ).toBe(true);
      const j = (
        await c.query("select * from claim_dictionary_translation_job_v1()")
      ).rows[0];
      expect(j.word_entry_id).toBe(user);
      expect(
        (
          await c.query(
            "select status from dictionary_translation_jobs where word_entry_id=$1",
            [id],
          )
        ).rows[0].status,
      ).toBe("superseded");
      expect(
        (
          await c.query(
            "select count(*)::int n from word_entry_translations where word_entry_id in ($1,$2)",
            [id, user],
          )
        ).rows[0].n,
      ).toBe(2);
    });
  });
  test("registration does not supersede an existing foreground job", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      const t = (
        await c.query(
          "insert into word_entry_translations(word_entry_id,target_lang,provider,status,source_content_revision,overlay) values($1,'ru','openai','ready','old','{}') returning updated_at::text t",
          [id],
        )
      ).rows[0].t;
      const source = (
        await c.query(
          "select dictionary_translation_source_v1($1)->>'revision' revision",
          [id],
        )
      ).rows[0].revision;
      const user = (
        await c.query(
          "select * from enqueue_dictionary_translation_job_v1($1,'ru','openai','different','new','policy','provider',10,false)",
          [id],
        )
      ).rows[0];
      const result = (
        await c.query(
          "select dictionary_bulk_register_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            run,
            id,
            "ru",
            source,
            t,
            "fingerprint",
            "new",
            "policy",
            "provider",
          ],
        )
      ).rows[0].result;
      expect(result).toBe("job_exists");
      const saved = (
        await c.query(
          "select status,priority from dictionary_translation_jobs where id=$1",
          [user.id],
        )
      ).rows[0];
      expect(saved).toEqual({ status: "queued", priority: 10 });
    });
  });
  test("cancellation refuses to close a run with an active lease", async () => {
    await withTransaction(pool, async (c) => {
      const { id, run } = await setup(c);
      expect(await add(c, run, id)).toBe("registered");
      await c.query("select dictionary_bulk_set_state_v1($1,'running')", [run]);
      const job = (
        await c.query("select * from claim_dictionary_bulk_job_v1($1)", [run])
      ).rows[0];
      await c.query("select dictionary_bulk_set_state_v1($1,'paused')", [run]);
      expect(
        (await c.query("select dictionary_bulk_cancel_v1($1) result", [run]))
          .rows[0].result,
      ).toBe(false);
      expect(
        (
          await c.query(
            "select status from dictionary_translation_jobs where id=$1",
            [job.id],
          )
        ).rows[0].status,
      ).toBe("running");
    });
  });
  test("registration fails closed at the shared backlog ceiling", async () => {
    await withTransaction(pool, async (c) => {
      const { id, d, run } = await setup(c);
      await c.query(
        `insert into word_entries(language_code,headword,dictionary_id,raw) select 'nl','load-'||i,$1,'{}'::jsonb from generate_series(1,1000) i`,
        [d],
      );
      await c.query(
        `insert into dictionary_translation_jobs(word_entry_id,target_lang,provider,source_fingerprint,source_row_revision,source_content_revision,translation_policy_version,provider_revision) select id,'en','openai','fingerprint',repeat('a',64),'content','policy','provider' from word_entries where dictionary_id=$1 and id<>$2`,
        [d, id],
      );
      await c.query(
        `insert into private.dictionary_bulk_jobs(run_id,job_id,observed_cache_updated_at) select $1,j.id,clock_timestamp() from dictionary_translation_jobs j join word_entries w on w.id=j.word_entry_id where w.dictionary_id=$2`,
        [run, d],
      );
      expect(await add(c, run, id)).toBe("queue_full");
      expect(
        (
          await c.query(
            "select count(*)::int n from dictionary_translation_jobs where word_entry_id=$1",
            [id],
          )
        ).rows[0].n,
      ).toBe(0);
    });
  }, 20000);
});
