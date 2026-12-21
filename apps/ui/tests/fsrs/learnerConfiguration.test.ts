import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getDbUrl, runMigrations, seedAuthSession, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
async function register(db: PoolClient) {
  const id = randomUUID();
  await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@test.local`]);
  return id;
}
async function identify(db: PoolClient, id: string) {
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
  await seedAuthSession(db, id);
}
async function read(db: PoolClient) {
  return (await db.query("select public.read_learner_configuration_v1() as value")).rows[0].value;
}
async function settings(db: PoolClient, id: string) {
  const { rows } = await db.query(`select language_code, material_preferences, material_preferences_revision,
    training_translation_swipe_enabled, training_audio_swipe_enabled, training_show_question_on_answer
    from public.user_settings where user_id=$1`, [id]);
  return rows[0];
}

describe.skipIf(!url)("learner configuration", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("snapshots registration defaults and saves the language choice only once", () =>
    withTransaction(pool, async db => {
      const first = await register(db);
      const seeded = await settings(db, first);
      expect(seeded).toMatchObject({
        language_code: "nl", training_translation_swipe_enabled: true,
        training_audio_swipe_enabled: true, training_show_question_on_answer: false,
        material_preferences: { learningLanguages: [{ code: "nl", paused: false }] },
      });

      await db.query(`update private.new_learner_defaults set primary_language='en',
        translation_swipe=false, offer_language_choice=false,
        material_preferences='{"schemaVersion":1,"learningLanguages":[{"code":"en","paused":false}],"disabledDictionaryIds":[]}'
        where singleton`);
      const second = await register(db);
      expect(await settings(db, second)).toMatchObject({ language_code: "nl", training_translation_swipe_enabled: false, material_preferences: { learningLanguages: [{code:"nl",paused:false}] } });
      expect(await settings(db, first)).toEqual(seeded);

      await identify(db, first);
      await db.query("set local role authenticated");
      expect(await read(db)).toEqual({
        trainingQuestionReminder: false,
        learningLanguageChoices: [{code:"nl",paused:false},{code:"en",paused:true}],
      });
      await db.query("savepoint invalid_selection");
      await expect(db.query("select public.choose_initial_learning_languages_v1(array['de'])")).rejects.toMatchObject({ code: "22023" });
      await db.query("rollback to savepoint invalid_selection");
      const choose = (codes: string[]) => db.query("select public.choose_initial_learning_languages_v1($1) as result", [codes]);
      expect((await choose(["en"])).rows[0].result).toBe("saved");
      expect((await choose(["nl"])).rows[0].result).toBe("superseded");
      expect((await read(db)).learningLanguageChoices).toBeNull();
      await db.query("reset role");
      await identify(db, second);
      await db.query("set local role authenticated");
      expect((await read(db)).learningLanguageChoices).toBeNull();
      await db.query("reset role");
      expect(await settings(db, first)).toMatchObject({
        language_code: "en", material_preferences_revision: 1,
        material_preferences: { learningLanguages: [{ code: "en", paused: false }] },
      });
    }));

  test("initial setup commits only the chosen language, translation and tour decision atomically", () =>
    withTransaction(pool, async db => {
      const id = await register(db);
      await identify(db, id);
      await db.query("set local role authenticated");
      await db.query("savepoint invalid_setup");
      await expect(db.query("select public.complete_initial_language_setup_v1('nl',false,'INVALID',false)"))
        .rejects.toMatchObject({code:"22023"});
      await db.query("rollback to savepoint invalid_setup");
      expect((await db.query("select public.complete_initial_language_setup_v1('en',false,'ru',false) as result")).rows[0].result).toBe("saved");
      expect((await db.query("select public.complete_initial_language_setup_v1('nl',false,'fr',true) as result")).rows[0].result).toBe("superseded");
      await db.query("reset role");
      const saved = (await db.query("select language_code,material_preferences,translation_lang,preferences from user_settings where user_id=$1",[id])).rows[0];
      expect(saved).toMatchObject({language_code:"en",translation_lang:"ru",preferences:{onboardingCompleted:true},
        material_preferences:{learningLanguages:[{code:"en",paused:false}]}});
    }));

  test("restart preserves other languages and rejects stale revisions", () => withTransaction(pool, async db => {
    const id = await register(db); await identify(db,id); await db.query("set local role authenticated");
    const doc = {schemaVersion:1, learningLanguages:[{code:"nl",paused:false},{code:"en",paused:false}], disabledDictionaryIds:[]};
    expect((await db.query("select public.restart_language_setup_v1(0,$1,'en','ru','ru') as result",[doc])).rows[0].result).toBe("saved");
    expect((await db.query("select public.restart_language_setup_v1(0,$1,'nl','en','en') as result",[doc])).rows[0].result).toBe("conflict");
    await db.query("reset role");
    const saved=(await db.query("select material_preferences, language_code, translation_lang, preferences from user_settings where user_id=$1",[id])).rows[0];
    expect(saved).toMatchObject({material_preferences:doc,language_code:"en",translation_lang:"ru",preferences:{onboardingLanguage:"ru"}});
  }));

  test("restart preserves the implicit catalog when the selected language was already active", () => withTransaction(pool, async db => {
    const id=await register(db); await identify(db,id); await db.query("set local role authenticated");
    const doc={schemaVersion:1,learningLanguages:[],disabledDictionaryIds:[]};
    expect((await db.query("select public.restart_language_setup_v1(0,$1,'nl','en','en') as result",[doc])).rows[0].result).toBe("saved");
    await db.query("reset role");
    expect((await settings(db,id)).material_preferences).toEqual(doc);
  }));

  test("initial selection rejects several active languages", () => withTransaction(pool, async db => {
    const id=await register(db); await identify(db,id); await db.query("set local role authenticated");
    await db.query("savepoint multi");
    await expect(db.query("select public.choose_initial_learning_languages_v1(array['nl','en'])")).rejects.toMatchObject({code:"22023"});
    await db.query("rollback to savepoint multi");
  }));

  test("accepting the guide is durable across reloads", () => withTransaction(pool, async db => {
    const id = await register(db); await identify(db, id); await db.query("set local role authenticated");
    expect((await db.query("select public.complete_initial_language_setup_v1('nl',false,'en',true) as result")).rows[0].result).toBe("saved");
    await db.query("reset role");
    const saved = (await db.query("select preferences from user_settings where user_id=$1",[id])).rows[0];
    expect(saved.preferences).toMatchObject({onboardingCompleted:false,onboardingInitialLanguagesChosen:true});
  }));

  test("a competing welcome confirmation preserves the single committed language", async () => {
    const first = await pool.connect();
    const second = await pool.connect();
    let id: string | undefined;
    try {
      await first.query("begin");
      id = await register(first);
      await identify(first, id);
      await first.query("commit");
      await first.query("begin");
      await identify(first, id);
      await first.query("select public.choose_initial_learning_languages_v1(array['en'])");
      await second.query("begin");
      await second.query("set local statement_timeout='5s'");
      await second.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.session_id',$1,true)", [id]);
      const pendingConfirmation = second.query("select public.choose_initial_learning_languages_v1(array['nl']) as value");
      await first.query("commit");
      const duplicate = await pendingConfirmation;
      expect(duplicate.rows[0].value).toBe("superseded");
      expect(await settings(second, id)).toMatchObject({
        language_code: "en", material_preferences_revision: 1,
        material_preferences: {learningLanguages: [{code:"en",paused:false}]},
      });
    } finally {
      await second.query("rollback");
      await first.query("rollback");
      if (id) await first.query("delete from auth.users where id=$1", [id]);
      second.release();
      first.release();
    }
  });

  test("a saved material revision takes precedence over the welcome choice", () =>
    withTransaction(pool, async db => {
      const id = await register(db);
      // The plain Postgres test shim does not grant the Supabase Auth schema by default.
      await db.query("grant usage on schema auth to authenticated");
      await identify(db, id);
      await db.query("set local role authenticated");
      const document = { schemaVersion: 1, learningLanguages: [{ code: "de", paused: false }], disabledDictionaryIds: [] };
      await db.query("select public.save_account_material_preferences_v1(0,$1)", [document]);
      expect((await read(db)).learningLanguageChoices).toBeNull();
      expect((await db.query("select public.choose_initial_learning_languages_v1(array['nl']) as result")).rows[0].result).toBe("superseded");
      await db.query("reset role");
      expect((await settings(db, id)).material_preferences).toEqual(document);
    }));

  test("switches a live feature between off, an account or group, and everyone", () =>
    withTransaction(pool, async db => {
      const direct = await register(db);
      const member = await register(db);
      const other = await register(db);
      const { rows: [{ id: group }] } = await db.query(
        "insert into public.dictionary_access_groups(key,name) values($1,'Fixture testers') returning id",
        [`fixture-${randomUUID()}`],
      );
      const feature = "training_question_reminder";
      await db.query("insert into private.learner_feature_groups values($1,$2)", [feature, group]);
      await db.query("insert into private.learner_feature_users values($1,$2)", [feature, direct]);
      await db.query("insert into public.dictionary_access_group_members(group_id,user_id) values($1,$2)", [group, member]);

      async function effective(id: string) {
        await identify(db, id);
        await db.query("set local role authenticated");
        const result = await read(db);
        await db.query("reset role");
        expect(Object.keys(result).sort()).toEqual(["learningLanguageChoices", "trainingQuestionReminder"]);
        return result.trainingQuestionReminder;
      }
      async function mode(value: string) {
        await db.query("update private.learner_feature_flags set mode=$1 where key=$2", [value, feature]);
      }

      expect(await effective(direct)).toBe(false);
      await mode("targeted");
      expect(await effective(direct)).toBe(true);
      expect(await effective(member)).toBe(true);
      expect(await effective(other)).toBe(false);
      await db.query("delete from public.dictionary_access_group_members where group_id=$1", [group]);
      expect(await effective(member)).toBe(false);
      await mode("all");
      expect(await effective(other)).toBe(true);
      await mode("off");
      expect(await effective(other)).toBe(false);
      await db.query("delete from auth.sessions where user_id=$1", [other]);
      await db.query("set local role authenticated");
      await db.query("savepoint stale_session");
      await expect(read(db)).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to savepoint stale_session");
      await db.query("set local role anon");
      await expect(read(db)).rejects.toMatchObject({ code: "42501" });
    }));
});

describe.skipIf(!url)("Paddle Live checkout admission", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("defaults to off and controls reservations with the effective audience", () =>
    withTransaction(pool, async db => {
      const pilot = await register(db);
      const other = await register(db);
      const price = "pri_" + "a".repeat(26);
      const flag = "paddle_live_checkout";
      const asService = async (id: string) => {
        await db.query("set local role service_role");
        const enabled = await db.query("select public.read_paddle_live_checkout_enabled_v1($1) as value", [id]);
        const claim = await db.query("select public.claim_enabled_paddle_live_checkout_v1($1,$2,'month',$3) as value", [id, randomUUID(), price]);
        await db.query("reset role");
        return [enabled.rows[0].value, claim.rows[0].value.status];
      };
      expect(await asService(pilot)).toEqual([false, "disabled"]);
      expect(await db.query("select 1 from private.paddle_live_checkout_reservations where user_id=$1", [pilot]))
        .toMatchObject({ rowCount: 0 });

      await db.query("insert into private.learner_feature_users values($1,$2)", [flag, pilot]);
      await db.query("update private.learner_feature_flags set mode='targeted' where key=$1", [flag]);
      expect(await asService(pilot)).toEqual([true, "claimed"]);
      expect(await asService(other)).toEqual([false, "disabled"]);

      await db.query("update private.learner_feature_flags set mode='all' where key=$1", [flag]);
      expect(await asService(other)).toEqual([true, "claimed"]);
      await db.query("update private.learner_feature_flags set mode='off' where key=$1", [flag]);
      expect(await asService(pilot)).toEqual([false, "disabled"]);
      expect(await db.query("select 1 from private.paddle_live_checkout_reservations where user_id=$1", [pilot]))
        .toMatchObject({ rowCount: 1 });

      const { rows: [acl] } = await db.query(`
        select has_function_privilege('authenticated', 'public.read_paddle_live_checkout_enabled_v1(uuid)', 'EXECUTE') as read,
               has_function_privilege('anon', 'public.claim_enabled_paddle_live_checkout_v1(uuid,uuid,text,text)', 'EXECUTE') as claim,
               has_table_privilege('service_role', 'private.learner_feature_flags', 'UPDATE') as write
      `);
      expect(acl).toEqual({ read: false, claim: false, write: false });
    }));
});
