import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();

const call = async (db: PoolClient, sql: string, args: unknown[]) => (await db.query(sql, args)).rows[0].value;

async function createOwner(db: PoolClient) {
  const id = randomUUID();
  const email = `${id}@owner.example.test`;
  await db.query(
    "INSERT INTO public.admin_operators(email,is_active,permissions) VALUES($1,true,private.admin_owner_permissions_v1())",
    [email],
  );
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,$2)", [id, email]);
  await db.query("UPDATE public.admin_operators SET user_id=$1 WHERE email=$2", [id, email]);
  return id;
}

async function createUser(db: PoolClient, confirmed = true, email = `${randomUUID()}@learner.example.test`) {
  const id = randomUUID();
  await db.query(
    "INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,CASE WHEN $3::boolean THEN now() END)",
    [id, email, confirmed],
  );
  return id;
}

function groupValue(key: string, options: Record<string, boolean> = {}) {
  return {
    key,
    name: key,
    description: null,
    assignOnRegistration: false,
    assignOnInvitation: false,
    grantsPremium: false,
    ...options,
  };
}

function saveGroup(
  db: PoolClient,
  actor: string,
  value: ReturnType<typeof groupValue>,
  existing?: { id: string; revision: string },
) {
  return call(db, "SELECT public.admin_save_learner_group_v1($1,$2,$3,$4,$5) AS value", [
    actor, randomUUID(), existing?.id ?? null, existing?.revision ?? null, value,
  ]);
}

describe.skipIf(!url)("learner group policies", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("assigns future registrations and confirmed invitations, keeps testers manual, and computes live Premium", () =>
    withTransaction(pool, async db => {
      const owner = await createOwner(db);
      const old = await createUser(db);
      const primary = groupValue("new-learners", { assignOnRegistration: true });
      const premium = groupValue("learner-extra", { assignOnRegistration: true, grantsPremium: true });
      const invite = groupValue("invited", { assignOnInvitation: true });
      const primaryGroup = (await saveGroup(db, owner, primary)).group;
      const premiumGroup = (await saveGroup(db, owner, premium)).group;
      const inviteGroup = (await saveGroup(db, owner, invite)).group;
      expect((await saveGroup(db, old, groupValue("unauthorized"))).error).toBe("forbidden");
      expect((await saveGroup(db, owner, primary)).error).toBe("group_key_conflict");
      expect((await saveGroup(db, owner, groupValue("testers", { assignOnRegistration: true }))).error)
        .toBe("invalid_request");

      const email = `${randomUUID()}@invite.example.test`;
      const invited = await createUser(db, false, email);
      await call(db, "SELECT public.admin_admission_mutate($1,'invite',ARRAY[$2::text],NULL,$3) AS value",
        [owner, email, randomUUID()]);
      const memberships = async (id: string) => (await db.query(
        "SELECT group_id,assignment_source FROM public.dictionary_access_group_members WHERE user_id=$1",
        [id],
      )).rows;
      expect(await memberships(old)).toEqual([]);
      expect(await memberships(invited)).toEqual([]);
      await db.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1", [invited]);
      expect(await memberships(invited)).toEqual(expect.arrayContaining([
        { group_id: primaryGroup.id, assignment_source: "registration" },
        { group_id: premiumGroup.id, assignment_source: "registration" },
        { group_id: inviteGroup.id, assignment_source: "invitation" },
      ]));
      expect(await memberships(invited)).toHaveLength(3);
      await call(db, "SELECT public.replace_dictionary_access_group($1,$2,ARRAY[$3::uuid]) AS value",
        [invite.key, invite.name, invited]);
      expect(await memberships(invited)).toContainEqual({ group_id: inviteGroup.id, assignment_source: "invitation" });
      const revokedEmail = `${randomUUID()}@invite.example.test`;
      const revoked = await createUser(db, false, revokedEmail);
      for (const action of ["invite", "revoke"]) {
        await call(db, "SELECT public.admin_admission_mutate($1,$2,ARRAY[$3::text],NULL,$4) AS value",
          [owner, action, revokedEmail, randomUUID()]);
      }
      await db.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1", [revoked]);
      expect(await memberships(revoked)).not.toContainEqual({
        group_id: inviteGroup.id, assignment_source: "invitation",
      });
      expect(await call(db, "SELECT has_pending_group_invitation AS value FROM private.admission_requests WHERE email=$1", [email]))
        .toBe(false);

      const tier = (id: string) => call(db, "SELECT private.effective_learning_tier_v1($1,now()) AS value", [id]);
      expect(await tier(invited)).toBe("premium");
      const activity = await call(db, "SELECT public.admin_owner_user_access_v1($1,$2,$3,NULL,NULL) AS value",
        [owner, invited, randomUUID()]);
      expect(activity.groups).toContainEqual(expect.objectContaining({
        id: premiumGroup.id, member: true, source: "registration", grantsPremium: true,
      }));
      const removed = await call(db, "SELECT public.admin_owner_user_access_v1($1,$2,$3,$4,false) AS value",
        [owner, invited, randomUUID(), premiumGroup.id]);
      expect(removed.groups).toContainEqual(expect.objectContaining({ id: premiumGroup.id, member: false, source: null }));
      expect(await tier(invited)).toBe("free");
      await db.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1", [invited]);
      await db.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1", [invited]);
      expect(await tier(invited)).toBe("free");

      await db.query(
        "INSERT INTO private.manual_premium_grants(request_id,user_id,operator_id,valid_until,reason) VALUES($1,$2,$3,now()+interval '1 day','QA')",
        [randomUUID(), invited, owner],
      );
      expect(await tier(invited)).toBe("premium");

      const edited = await saveGroup(db, owner, { ...primary, assignOnRegistration: false }, primaryGroup);
      expect(edited.group.assignOnRegistration).toBe(false);
      expect((await saveGroup(db, owner, primary, primaryGroup)).error).toBe("stale_revision");
      expect(await memberships(invited)).toContainEqual({ group_id: primaryGroup.id, assignment_source: "registration" });
      expect(await memberships(await createUser(db))).not.toContainEqual({
        group_id: primaryGroup.id, assignment_source: "registration",
      });
      expect(await call(db, "SELECT count(*)::int AS value FROM public.admin_audit_events WHERE action IN ('learner.group.created','learner.group.updated') AND operator_user_id=$1",
        [owner])).toBe(4);
    }));

  test("prioritizes exclusions in both enabled modes and preserves them across legacy saves", () =>
    withTransaction(pool, async db => {
      const owner = await createOwner(db);
      const excludedMember = await createUser(db);
      const includedMember = await createUser(db);
      const excludedDirect = await createUser(db);
      const outsider = await createUser(db);
      const includedGroup = (await saveGroup(db, owner, groupValue("included"))).group;
      const excludedGroup = (await saveGroup(db, owner, groupValue("excluded"))).group;
      await db.query(
        "INSERT INTO public.dictionary_access_group_members(group_id,user_id) VALUES($1,$2),($1,$3),($4,$2)",
        [includedGroup.id, excludedMember, includedMember, excludedGroup.id],
      );
      const enabled = (id: string) =>
        call(db, "SELECT private.learner_feature_enabled_v1('product_analytics',$1) AS value", [id]);
      const flags = await call(db, "SELECT public.admin_read_learner_config_v1($1,$2,NULL,NULL)->'flags' AS value",
        [owner, randomUUID()]);
      const initial = flags.find((flag: { key: string }) => flag.key === "product_analytics");
      const save = (revision: string, value: Record<string, unknown>) => call(db,
        "SELECT public.admin_save_learner_config_v1($1,$2,NULL,NULL,'product_analytics',$3,$4) AS value",
        [owner, randomUUID(), revision, value]);
      expect(initial).toMatchObject({ editable: true, value: { mode: "all", excludedGroupIds: [], excludedUserIds: [] } });
      expect(await enabled(excludedMember)).toBe(true);
      expect(await enabled(owner)).toBe(true);
      const groupIds = [includedGroup.id];
      const userIds = [excludedDirect, owner];
      expect(await save(initial.revision, {
        mode: "all", groupIds, userIds, excludedGroupIds: [], excludedUserIds: [randomUUID()],
      })).toEqual({ error: "audience_unavailable" });
      const reminder = flags.find((flag: { key: string }) => flag.key === "training_question_reminder");
      expect(await call(db,
        "SELECT public.admin_save_learner_config_v1($1,$2,NULL,NULL,'training_question_reminder',$3,$4) AS value",
        [owner, randomUUID(), reminder.revision, { mode: "targeted", groupIds: [], userIds: [owner] }],
      )).toEqual({ error: "audience_unavailable" });
      const targeted = await save(initial.revision, {
        mode: "targeted", groupIds, userIds, excludedGroupIds: [excludedGroup.id], excludedUserIds: [excludedDirect],
      });
      expect(await enabled(includedMember)).toBe(true);
      expect(await enabled(owner)).toBe(true);
      expect(await enabled(excludedMember)).toBe(false);
      expect(await enabled(excludedDirect)).toBe(false);
      expect(await enabled(outsider)).toBe(false);
      const all = await save(targeted.revision, { mode: "all", groupIds, userIds, excludedUserIds: [excludedDirect, owner] });
      expect(all.value.excludedGroupIds).toEqual([excludedGroup.id]);
      expect(await enabled(owner)).toBe(false);
      expect(await enabled(excludedMember)).toBe(false);
      expect(await enabled(excludedDirect)).toBe(false);
      expect(await enabled(outsider)).toBe(true);
      await save(all.revision, { ...all.value, mode: "off" });
      expect(await enabled(includedMember)).toBe(false);
    }));
});
