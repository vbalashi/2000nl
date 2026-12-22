import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSession, getDbUrl, insertWord, runMigrations, withTransaction } from "./dbTestUtils";

const dbUrl = getDbUrl();
const direct = "word-to-definition", reverse = "definition-to-word";

async function setActor(db: PoolClient, user: string) {
  await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
    [user, JSON.stringify({sub:user, role:"authenticated", session_id:user})]);
  await db.query("set local role authenticated");
}

(dbUrl ? describe : describe.skip)("session new meanings", () => {
  const pool = new Pool({connectionString:dbUrl});
  beforeAll(async () => { await runMigrations(pool); });
  afterAll(async () => { await pool.end(); });

  test("counts first starts once, excluding another session, previous learning, marks, reviews and incomplete runs", async () => {
    await withTransaction(pool, async db => {
      const user = randomUUID(), other = randomUUID();
      await ensureUserWithSession(db, user);
      await ensureUserWithSession(db, other);
      const context = randomUUID(), run = randomUUID(), previous = randomUUID(), active = randomUUID(), reviews = randomUUID();
      for (const id of [run, previous, active, reviews, context]) {
        await db.query(`insert into public.training_sessions
          (id,user_id,session_size,card_type_ids,card_filter,completed_at,completion_reason)
          values($1,$2,'10',$3,'both',case when $4 then now() end,case when $4 then 'completed' end)`,
        [id,user,[direct, reverse],id !== active]);
      }
      await db.query(`update public.training_sessions set card_type_ids = array['definition-to-word'],
        training_filter='{"presentationMode":"word-in-context"}' where id=$1`, [context]);
      let ordinal = 0;
      const add = async (session: string, entry: string, mode: string, action: string, consumed = true) => {
        const event = randomUUID();
        await db.query(`insert into public.training_session_members(session_id, ordinal, entry_id, card_type_id, queue_source, consumed_at)
          values($1,$2,$3,$4,'new',case when $5 then now() end)`, [session,++ordinal,entry,mode,consumed]);
        await db.query(`insert into public.user_card_action_events(user_id,entry_id,card_type_id,action,client_event_id,action_payload_hash,created_at)
          values($1,$2,$3,$4,$5,'fixture',now() - interval '1 minute' + $6 * interval '1 second')`,[user,entry,mode,action,event,ordinal]);
        await db.query(`insert into public.training_session_action_bindings(user_id,client_event_id,session_id,entry_id,card_type_id)
          values($1,$2,$3,$4,$5)`,[user,event,session,entry,mode]);
      };
      const entry = () => insertWord(db,randomUUID());
      const both = await entry(), old = await entry(), legacy = await entry();
      await add(previous, old, direct, "start-learning");
      // A context exercise on an already started direct meaning is not a new meaning.
      await add(context, old, reverse, "start-learning");
      const imported = await entry(), automatic = await entry(), viewed = await entry();
      await add(context, imported, reverse, "start-learning");
      await add(run, automatic, reverse, "start-learning");
      await add(run, viewed, reverse, "start-learning");
      await db.query(`insert into public.user_card_status
        (user_id,entry_id,card_type_id,fsrs_enabled,in_learning,last_seen_at,seen_count,next_review_at)
        values ($1,$2,$5,true,true,now()-interval '2 days',1,now()+interval '1 day'),
          ($1,$3,$5,true,true,null,0,now()-interval '2 days'),
          ($1,$4,$5,true,true,now()-interval '2 days',0,now()-interval '2 days')`,
      [user,imported,automatic,viewed,direct]);
      await add(run, both, direct, "start-learning");
      await add(run, both, reverse, "start-learning");
      await add(run, await entry(), reverse, "start-learning");
      await add(run, await entry(), direct, "mark-known");
      await add(run, await entry(), direct, "start-learning", false);
      await add(run, legacy, direct, "start-learning");
      await db.query(`insert into public.user_review_log(user_id,word_id,mode,grade,review_type,reviewed_at)
        values($1,$2,$3,3,'review',now() - interval '2 days')`,[user,legacy,reverse]);
      await add(reviews, both, reverse, "review-card");

      const read = async (id:string) => (await db.query("select public.get_training_session_new_meanings_v1($1) as n",[id])).rows[0].n;
      await setActor(db,user);
      expect(await read(run)).toBe(4);
      expect(await read(context)).toBe(0);
      expect(await read(previous)).toBe(1);
      expect(await read(reviews)).toBe(0);
      expect(await read(active)).toBeNull();
      expect(await read(run)).toBe(4);
      await db.query("reset role");
      await setActor(db,other);
      expect(await read(run)).toBeNull();
    });
  });
});
