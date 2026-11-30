import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getDbUrl, runMigrations, seedAuthSession, withTransaction } from "./dbTestUtils";

const url = getDbUrl();

async function user(db: PoolClient, marked = false) {
  const id = randomUUID();
  const email = `${id}@qa.example.test`;
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values($1,$2,now(),$3)",
    [id, email, { is_qa_test_user: marked }],
  );
  await db.query("insert into auth.identities(user_id) values($1)", [id]);
  return { id, email };
}

async function owner(db: PoolClient) {
  const id = randomUUID();
  const email = `${id}@owner.example.test`;
  await db.query(
    "insert into public.admin_operators(email,is_active,permissions) values($1,true,private.admin_owner_permissions_v1())",
    [email],
  );
  await db.query("insert into auth.users(id,email) values($1,$2)", [id, email]);
  await db.query("update public.admin_operators set user_id=$1 where email=$2", [id, email]);
  return id;
}

const call = async (db: PoolClient, sql: string, args: unknown[]) => (await db.query(sql, args)).rows[0].value;

describe.skipIf(!url)("admin learner configuration", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("saves one audited defaults revision, rejects stale writes and resolves the edited audience", () =>
    withTransaction(pool, async db => {
      const operator = await owner(db);
      const direct = await user(db);
      const member = await user(db);
      const group = (await db.query(
        "insert into public.dictionary_access_groups (key,name) values($1,'QA') returning id",
        [randomUUID()],
      )).rows[0].id;
      await db.query("insert into public.dictionary_access_group_members(group_id,user_id) values($1,$2)", [group, member.id]);
      const read = () => call(db, "select public.admin_read_learner_config_v1($1,$2,null,null) value", [operator, randomUUID()]);
      const write = (key: string, revision: string, value: unknown, request = randomUUID()) =>
        call(db, "select public.admin_save_learner_config_v1($1,$2,null,null,$3,$4,$5) value",
          [operator, request, key, revision, value]);
      const settings = await read();
      const { revision, value } = settings.registration;
      const requestId = randomUUID();
      const saved = await write("registration", revision, { ...value, audioSwipe: false }, requestId);
      expect(saved.value.audioSwipe).toBe(false);
      expect(saved.revision).not.toBe(revision);
      expect(await write("registration", revision, value)).toEqual({ error: "stale_revision" });
      expect(await write("registration", saved.revision, { ...value, primaryLanguage: "xx" })).toEqual({ error: "invalid_request" });
      expect(await call(db, "select change_details value from public.admin_audit_events where request_id=$1", [requestId]))
        .toEqual({ before: settings.registration, after: saved });

      const feature = settings.flags.find((flag: { key: string }) => flag.key === "training_question_reminder");
      const featureValue = { mode: "targeted", groupIds: [group], userIds: [direct.id] };
      expect((await write(feature.key, feature.revision, featureValue)).value).toEqual(featureValue);
      expect(await call(db, "select private.learner_feature_enabled_v1($1,$2) value", [feature.key, direct.id])).toBe(true);
      expect(await call(db, "select private.learner_feature_enabled_v1($1,$2) value", [feature.key, member.id])).toBe(true);
      expect(await write("paddle_live_checkout", feature.revision, featureValue)).toEqual({ error: "invalid_request" });
    }));

  test("removes only a confirmed, marked eligible account and preserves protected identities", () =>
    withTransaction(pool, async db => {
      const operator = await owner(db);
      const disposable = await user(db, true);
      const ordinary = await user(db);
      const premium = await user(db, true);
      const sharer = await user(db, true);
      await seedAuthSession(db, disposable.id);
      await db.query("insert into public.user_word_lists(user_id,name) values($1,'QA'),($2,'Other')", [disposable.id, ordinary.id]);
      await db.query(`insert into private.manual_premium_grants(request_id,user_id,operator_id,valid_until,reason)
        values($1,$2,$3,now()+interval '1 day','QA')`, [randomUUID(), premium.id, operator]);
      await db.query(`with label as (
        insert into private.collection_labels(user_id,name) values($1,'QA') returning id
      ) insert into private.label_sharing_roots(owner_user_id,label_id) select $1,id from label`, [sharer.id]);
      const remove = (target: typeof disposable, confirm = target.email, actor = operator) =>
        call(db, "select public.admin_remove_qa_account_v1($1,$2,null,null,$3,$4) value",
          [actor, randomUUID(), target.id, confirm]);
      expect(await remove(disposable, disposable.email, ordinary.id)).toEqual({ error: "forbidden" });
      expect(await remove(ordinary)).toEqual({ error: "qa_account_ineligible" });
      expect(await remove(premium)).toEqual({ error: "qa_account_ineligible" });
      expect(await remove(sharer)).toEqual({ error: "qa_account_ineligible" });
      expect(await remove(disposable, ordinary.email)).toEqual({ error: "invalid_confirmation" });
      expect(await remove(disposable)).toEqual({ removed: true });
      expect(await remove(disposable)).toEqual({ error: "not_found" });
      for (const table of ["auth.sessions", "auth.identities", "public.user_word_lists"]) {
        expect(await call(db, `select count(*)::int value from ${table} where user_id=$1`, [disposable.id])).toBe(0);
      }
      expect(await call(db, "select count(*)::int value from public.user_word_lists where user_id=$1", [ordinary.id])).toBe(1);
      expect(await call(db, "select target_id value from public.admin_audit_events where action='user.qa.removed' and operator_user_id=$1",
        [operator])).toBe(disposable.id);
    }));
});
