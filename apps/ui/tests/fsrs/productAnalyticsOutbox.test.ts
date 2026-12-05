import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();

async function makeAccount(db: PoolClient, id = randomUUID(), confirmed = false) {
  await db.query(
    "INSERT INTO auth.users(id, email, email_confirmed_at) VALUES ($1, $2, CASE WHEN $3 THEN clock_timestamp() END)",
    [id, id + "@qa.example.test", confirmed],
  );
  return id;
}

function claim(db: PoolClient, audience: string[]) {
  return db.query<{ id: string | null }>("SELECT public.claim_product_analytics_events_v1('staging', $1) AS id", [audience])
    .then(({ rows }) => rows[0].id);
}

function queued(db: PoolClient, id: string) {
  return db.query<{ event_name: string; training_family: string | null; outcome: string | null }>(
    "SELECT event_name, training_family, outcome FROM private.product_analytics_outbox WHERE user_id = $1 ORDER BY event_name",
    [id],
  ).then(({ rows }) => rows);
}

async function personalMeaning(db: PoolClient, user: string, headword: string, authenticate = true) {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [authenticate ? user : ""]);
  const dictionary = await db.query(
    "INSERT INTO public.dictionaries(language_code, slug, name, kind, owner_user_id, publication_state) VALUES ('nl', $1, 'QA', 'user', $2, 'unpublished') RETURNING id",
    [randomUUID(), user],
  );
  return (await db.query(
    `INSERT INTO public.word_entries(dictionary_id, language_code, headword, raw, management_kind)
     VALUES ($1, 'nl', $2, $3::jsonb, 'user') RETURNING id`,
    [dictionary.rows[0].id, headword, { headword, meanings: [{ definition: "QA fixture" }] }],
  )).rows[0].id;
}

async function training(db: PoolClient, user: string, family: string) {
  return (await db.query(
    `INSERT INTO public.training_sessions(user_id, session_size, card_type_ids, card_filter, exercise_family, created_at)
     VALUES ($1, '1', ARRAY['word-to-definition'], 'both', $2, clock_timestamp()) RETURNING id`,
    [user, family],
  )).rows[0].id;
}

describe.skipIf(!url)("product analytics outbox", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("signups, explicitly saved meanings and confirmed training transitions queue once", () =>
    withTransaction(pool, async db => {
      const included = randomUUID();
      const others = await makeAccount(db, randomUUID(), true);
      expect(await queued(db, others)).toEqual([]);
      expect(await claim(db, [included])).toBeNull();
      await makeAccount(db, included);
      await db.query("UPDATE auth.users SET email_confirmed_at = clock_timestamp() WHERE id = $1", [included]);
      await db.query("UPDATE auth.users SET email_confirmed_at = clock_timestamp() WHERE id = $1", [included]);
      await personalMeaning(db, included, "automatic", false);
      expect((await queued(db, included)).map(row => row.event_name)).toEqual(["signup_completed"]);
      const first = await personalMeaning(db, included, "first");
      await db.query("UPDATE public.word_entries SET headword = 'edited' WHERE id = $1", [first]);
      await personalMeaning(db, included, "second");

      for (const family of ["meaning", "idiom", "translation"]) {
        const session = await training(db, included, family);
        await db.query("UPDATE public.training_sessions SET planned_total = 1 WHERE id = $1", [session]);
        await db.query("UPDATE public.training_sessions SET planned_total = 2 WHERE id = $1", [session]);
        await db.query("UPDATE public.training_sessions SET completed_at = clock_timestamp(), completion_reason = 'completed' WHERE id = $1", [session]);
        await db.query("UPDATE public.training_sessions SET completed_at = clock_timestamp() WHERE id = $1", [session]);
      }
      const empty = await training(db, included, "meaning");
      await db.query("UPDATE public.training_sessions SET completed_at = clock_timestamp(), completion_reason = 'exhausted' WHERE id = $1", [empty]);
      await personalMeaning(db, others, "outside staging");

      const events = await queued(db, included);
      expect(events.map(row => row.event_name)).toEqual([
        "first_word_saved", "signup_completed", ...Array(3).fill("training_completed"), ...Array(3).fill("training_started"),
      ]);
      for (const name of ["training_started", "training_completed"]) {
        expect(events.filter(row => row.event_name === name).map(row => row.training_family).sort()).toEqual(["idiom", "meaning", "translation"]);
      }
      expect(await queued(db, others)).toEqual([]);
    }));

  test("a prior personal save and an account confirmed before activation do not become new milestones", () =>
    withTransaction(pool, async db => {
      const learner = await makeAccount(db, randomUUID(), true);
      const first = await personalMeaning(db, learner, "old saved");
      await db.query("DELETE FROM public.word_entries WHERE id = $1", [first]);
      await claim(db, [learner]);
      await personalMeaning(db, learner, "new saved");
      expect(await queued(db, learner)).toEqual([]);
    }));

  test("waits for admission before sending signup and discards rejected registrations", () =>
    withTransaction(pool, async db => {
      await db.query("UPDATE private.admission_control SET enabled=true, mode='approval-required'");
      const admitted = randomUUID();
      const rejected = randomUUID();
      await claim(db, [admitted, rejected]);
      await makeAccount(db, admitted, true);
      await makeAccount(db, rejected, true);
      expect(await claim(db, [admitted, rejected])).toBeNull();
      expect(await queued(db, admitted)).toMatchObject([{ event_name: "signup_completed", outcome: null }]);

      await db.query(`INSERT INTO private.admission_requests(email,user_id,status) VALUES
        ($1,$2,'approved'),($3,$4,'rejected')`,
      [admitted + "@qa.example.test", admitted, rejected + "@qa.example.test", rejected]);
      await db.query("UPDATE private.admission_requests SET status='approved' WHERE user_id = $1", [rejected]);
      await db.query(`UPDATE private.product_analytics_outbox SET next_attempt_at = statement_timestamp()
        WHERE user_id IN ($1,$2)`, [admitted, rejected]);
      const batch = await claim(db, [admitted, rejected]);
      expect(batch).not.toBeNull();
      expect((await db.query("SELECT user_id, attempts FROM public.prepare_product_analytics_delivery_v1($1)", [batch])).rows)
        .toEqual([{ user_id: admitted, attempts: 1 }]);
      expect(await queued(db, rejected)).toMatchObject([{ event_name: "signup_completed", outcome: "excluded" }]);
    }));

  test("counts a short run exhausted after consumption but excludes a run with only unavailable cards", () =>
    withTransaction(pool, async db => {
      const learner = await makeAccount(db, randomUUID(), true);
      await claim(db, [learner]);
      const entry = await personalMeaning(db, learner, "short run");
      for (const consumed of [true, false]) {
        const session = await training(db, learner, "meaning");
        await db.query(`INSERT INTO public.training_session_members(session_id,ordinal,entry_id,card_type_id,queue_source)
          VALUES ($1,1,$2,'word-to-definition','new')`, [session, entry]);
        await db.query("UPDATE public.training_sessions SET planned_total=1,requested_total=10 WHERE id=$1", [session]);
        if (consumed) {
          await db.query("UPDATE public.training_session_members SET consumed_at=clock_timestamp() WHERE session_id=$1", [session]);
        } else {
          await db.query(`UPDATE public.training_session_members SET unavailable_at=clock_timestamp(),
            unavailable_reason='qa' WHERE session_id=$1`, [session]);
        }
        await db.query("UPDATE public.training_sessions SET completed_at=clock_timestamp(),completion_reason='exhausted' WHERE id=$1", [session]);
      }
      expect((await queued(db, learner)).map(row => row.event_name))
        .toEqual(["first_word_saved", "training_completed", "training_started", "training_started"]);
    }));

  test("leases are exclusive and delivery rechecks the group exclusion and global switch", () =>
    withTransaction(pool, async db => {
      const learner = randomUUID();
      await claim(db, [learner]);
      await makeAccount(db, learner, true);
      const batch = await claim(db, [learner]);
      expect(batch).not.toBeNull();
      expect(await claim(db, [learner])).toBeNull();
      const group = (await db.query("INSERT INTO public.dictionary_access_groups(key,name) VALUES ($1,'QA') RETURNING id", [randomUUID()])).rows[0].id;
      await db.query("INSERT INTO public.dictionary_access_group_members(group_id,user_id) VALUES ($1,$2)", [group, learner]);
      await db.query("INSERT INTO private.learner_feature_excluded_groups(feature_key,group_id) VALUES ('product_analytics',$1)", [group]);
      expect((await db.query("SELECT * FROM public.prepare_product_analytics_delivery_v1($1)", [batch])).rows).toEqual([]);
      expect(await queued(db, learner)).toMatchObject([{ event_name: "signup_completed", outcome: "excluded" }]);

      await db.query("DELETE FROM private.learner_feature_excluded_groups WHERE group_id = $1", [group]);
      await personalMeaning(db, learner, "would otherwise deliver");
      await db.query("UPDATE private.learner_feature_flags SET mode='off' WHERE key='product_analytics'");
      expect(await claim(db, [learner])).toBeNull();
      expect(await queued(db, learner)).toMatchObject([
        { event_name: "first_word_saved", outcome: "excluded" }, { event_name: "signup_completed", outcome: "excluded" },
      ]);
    }));

  test("keeps claims and the private queue unavailable to client roles", () =>
    withTransaction(pool, async db => {
      const { rows } = await db.query(`SELECT role,
        has_function_privilege(role, 'public.claim_product_analytics_events_v1(text,uuid[])', 'execute') AS can_claim,
        has_table_privilege(role, 'private.product_analytics_outbox', 'select') AS can_read
        FROM unnest(ARRAY['anon','authenticated','service_role']) role`);
      expect(rows).toEqual([
        { role: "anon", can_claim: false, can_read: false },
        { role: "authenticated", can_claim: false, can_read: false },
        { role: "service_role", can_claim: true, can_read: false },
      ]);
    }));
});
