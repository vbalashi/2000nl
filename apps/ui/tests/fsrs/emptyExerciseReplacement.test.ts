import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, insertWord, runMigrations, withTransaction } from "./dbTestUtils";
import { createIdiomFixture } from "./knownExerciseFixtures";

const dbUrl = getDbUrl();
const empty = { runStatus: "empty", plannedTotal: 0 };
type Family = "translation" | "idiom";

async function start(
  client: PoolClient, user: string, family: Family, requestId: string,
  generation: number, parts: string[] = ["ww"],
) {
  const name = family === "idiom"
    ? "start_platform_v2_idiom_training_session($1,'direct',"
    : "start_platform_v2_translation_training_session_scoped($1,";
  const { rows } = await client.query(
    `select public.${name}'2',$2,null,'curated','both',$3::jsonb,2,$4::bigint) result`,
    [user, requestId, JSON.stringify({ partOfSpeech: parts }), generation],
  );
  return rows[0].result;
}

async function addMaterial(client: PoolClient, user: string, family: Family, part = "ww") {
  const fixture = await createIdiomFixture(client, user);
  if (family === "translation") {
    await client.query(`insert into private.platform_v2_content_nodes(
        id,entry_id,kind,binding_state,first_source_revision,last_source_revision,source_text_fingerprint,diagnostic_locator)
      values ($1,$2,'example','active','v1','v1',$3,'raw.meanings[0].examples[0]')`,
    [randomUUID(), fixture.entryId, randomUUID()]);
  }
  await client.query("update word_entries set part_of_speech=$2 where id=$1", [fixture.entryId, part]);
}

async function asLearner(client: PoolClient) {
  await client.query("select set_config('request.jwt.claim.role','authenticated',true)");
  await client.query("set local role authenticated");
}

async function snapshot(client: PoolClient, user: string) {
  await client.query("reset role");
  const { rows } = await client.query(
    `select
      (select to_jsonb(a) from training_active_runs a where user_id=$1) active,
      (select jsonb_agg(s order by s.id) from training_sessions s where user_id=$1) sessions,
      (select jsonb_agg(m order by m.ordinal) from training_session_members m
       join training_active_runs a using(session_id) where a.user_id=$1) meanings,
      (select jsonb_agg(m order by m.ordinal) from training_session_exercise_members m
       join training_active_runs a using(session_id) where a.user_id=$1) exercises,
      (select jsonb_agg(e order by e.target_id) from user_training_exercise_action_events e where e.user_id=$1) actions,
      (select jsonb_agg(e order by e.target_id) from user_training_exercise_state e where e.user_id=$1) memory,
      (select jsonb_agg(p) from private.training_current_card_permits p where p.user_id=$1) permits,
      (select jsonb_agg(r order by r.request_id) from training_exercise_run_start_receipts r where r.user_id=$1) starts`,
    [user],
  );
  await asLearner(client);
  return rows[0];
}

async function expectFailure(client: PoolClient, action: () => Promise<unknown>, message: string) {
  await client.query("savepoint rejected_start");
  await expect(action()).rejects.toThrow(message);
  await client.query("rollback to rejected_start; release rejected_start");
}

(dbUrl ? describe : describe.skip)("empty exercise replacement", () => {
  const pool = new Pool({ connectionString: dbUrl });
  beforeAll(() => runMigrations(pool));
  afterAll(() => pool.end());

  for (const family of ["idiom", "translation"] as const) {
    test.each(["translation", "idiom"] as const)(`${family} preserves partial %s progress and replays zero after material changes`, async previous => {
      const user = randomUUID();
      await withTransaction(pool, async client => {
        await addMaterial(client, user, previous, "zn");
        await addMaterial(client, user, previous, "zn");
        await asLearner(client);
        const old = await start(client, user, previous, randomUUID(), 0, ["zn"]);
        expect(old.plannedTotal).toBe(2);
        const next = async () => (await client.query(
          `select public.read_platform_v2_${previous}_training_session_next($1,$2) card`,
          [user, old.sessionId],
        )).rows[0].card;
        const answer = async () => {
          const card = await next();
          expect(card.status).toBe("ready");
          await client.query("reset role");
          await client.query("select set_config('request.jwt.claim.role','service_role',true)");
          await client.query("set local role service_role");
          const grade = await client.query(
            `select public.perform_platform_v2_${previous}_exercise_action_as_principal_v1(
              $1,$2,'untracked','success',$3,$4,$5,null) result`,
            [user, card.targetId, randomUUID(), card.direction, old.sessionId],
          );
          expect(grade.rows[0].result.status).toBe("accepted");
          await asLearner(client);
        };
        await answer();
        const pending = await next();
        const before = await snapshot(client, user);
        expect(before.active).toMatchObject({ generation: 1, session_id: old.sessionId });
        expect(before.exercises[0].consumed_at).toBeTruthy();
        expect(before.exercises[1].consumed_at).toBeNull();
        expect(before.actions).toHaveLength(1);

        const attempt = randomUUID();
        expect(await start(client, user, family, attempt, 1)).toEqual(empty);
        expect(await snapshot(client, user)).toEqual(before);
        await expectFailure(client, () => start(client, user, family, attempt, 1, ["bn"]),
          `${family}_training_session_start_idempotency_conflict`);
        const other = family === "idiom" ? "translation" : "idiom";
        await expectFailure(client, () => start(client, user, other, attempt, 1),
          `${other}_training_session_start_idempotency_conflict`);
        await expectFailure(client, () => start(client, user, family, randomUUID(), 0),
          "training_session_superseded");
        expect(await snapshot(client, user)).toEqual(before);

        expect(await next()).toEqual(pending);
        // Verify the pending card remains actionable, then continue with the
        // alternative path of replacing this still-unfinished run.
        await client.query("savepoint resume_old");
        await answer();
        expect((await next()).status).toBe("completed");
        await client.query("rollback to resume_old; release resume_old");
        await client.query("reset role");
        await addMaterial(client, user, family);
        await asLearner(client);
        expect(await start(client, user, family, attempt, 1, ["ww", "ww"])).toEqual(empty);
        const accepted = randomUUID();
        const replacement = await start(client, user, family, accepted, 1);
        expect(replacement).toMatchObject({ plannedTotal: 1, exerciseFamily: family });
        const after = await snapshot(client, user);
        expect(after.active).toMatchObject({ generation: 2, session_id: replacement.sessionId });
        expect(after.sessions).toHaveLength(2);
        expect(after.sessions).toContainEqual(expect.objectContaining({
          id: old.sessionId, superseded_by_session_id: replacement.sessionId,
        }));
        expect(after.actions).toEqual(before.actions);
        expect(await start(client, user, family, attempt, 1)).toEqual(empty);
        expect((await start(client, user, family, accepted, 1)).sessionId).toBe(replacement.sessionId);
        expect(await snapshot(client, user)).toEqual(after);
      }, user);
    });

    test(`${family} leaves a meaning queue intact on zero and late write failure`, async () => {
      const user = randomUUID();
      await withTransaction(pool, async client => {
        await ensureUserWithSettings(client, user);
        const ids = [await insertWord(client, randomUUID()), await insertWord(client, randomUUID())];
        const id = randomUUID();
        await client.query(
          `insert into training_sessions(id,user_id,session_size,card_type_ids,card_filter,planned_new,planned_total,requested_total)
           values ($1,$2,'2',array['word-to-definition'],'both',2,2,2)`, [id, user],
        );
        await client.query(
          `insert into training_session_members(session_id,ordinal,entry_id,card_type_id,queue_source,consumed_at)
           values ($1,1,$2,'word-to-definition','new',now()),($1,2,$3,'word-to-definition','new',null)`,
          [id, ...ids],
        );
        const before = await snapshot(client, user);
        expect(before.meanings).toHaveLength(2);
        expect(await start(client, user, family, randomUUID(), 1)).toEqual(empty);
        expect(await snapshot(client, user)).toEqual(before);

        await client.query("reset role");
        // Force an error after the provisional session has claimed active authority.
        await client.query(`create function pg_temp.reject_member() returns trigger language plpgsql as $$
          begin raise exception 'test_member_write_error'; end $$;
          create trigger reject_member before insert on public.training_session_exercise_members
          for each row execute function pg_temp.reject_member()`);
        await addMaterial(client, user, family);
        await asLearner(client);
        const retry = randomUUID();
        await expectFailure(client, () => start(client, user, family, retry, 1), "test_member_write_error");
        expect(await snapshot(client, user)).toEqual(before);
        await client.query("reset role");
        await client.query("drop trigger reject_member on public.training_session_exercise_members");
        await asLearner(client);
        expect((await start(client, user, family, retry, 1)).plannedTotal).toBe(1);
      }, user);
    });

    test(`${family} unscoped empty start creates only one exercise receipt`, async () => {
      const user = randomUUID();
      await withTransaction(pool, async client => {
        await ensureUserWithSettings(client, user);
        await asLearner(client);
        expect(await start(client, user, family, randomUUID(), 0)).toEqual(empty);
        const query = family === "idiom"
          ? "select start_platform_v2_idiom_training_session($1,'direct','1',$2) result"
          : "select start_platform_v2_translation_training_session($1,'1',$2) result";
        const request = randomUUID();
        for (let i = 0; i < 2; i++) {
          expect((await client.query(query, [user, request])).rows[0].result).toEqual(empty);
        }
        expect(await snapshot(client, user)).toMatchObject({ sessions: null, active: null, starts: null });
        await client.query("reset role");
        expect((await client.query(
          "select is_exercise from private.empty_training_start_receipts where user_id=$1 and request_id=$2",
          [user, request],
        )).rows).toEqual([{ is_exercise: true }]);
      }, user);
    });
  }
});
