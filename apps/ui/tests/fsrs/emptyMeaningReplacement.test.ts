import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, insertWord, runMigrations, withTransaction } from "./dbTestUtils";
import { createIdiomFixture, createSavedSentenceRun } from "./knownExerciseFixtures";

const dbUrl = getDbUrl();
const empty = {runStatus:"empty", plannedTotal:0};

async function actor(c: PoolClient, user: string, role = "authenticated") {
  await c.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true)", [user, role]);
}

async function setup(c: PoolClient, user: string) {
  await ensureUserWithSettings(c, user);
  await actor(c, user);
  const ids = [];
  for (let i=0; i<3; i++) ids.push(await insertWord(c, randomUUID()));
  return ids;
}

async function pick(c: PoolClient, ids:string[] = []) {
  const id = randomUUID();
  await c.query("insert into word_lists(id,language_code,slug,name) values($1,'nl',$2,'Fixture')",[id,"fixture-"+id]);
  await c.query("insert into word_list_items(list_id,word_id) select $1,unnest($2::uuid[])",[id,ids]);
  return id;
}

async function start(c: PoolClient, user: string, opts: {
  list?:string; request?:string; generation?:number; filter?:object; size?:string; mode?:string; cardFilter?:string; arity?:number;
} = {}) {
  const values = [user, [opts.mode ?? "word-to-definition"], opts.list ?? null, "curated", opts.cardFilter ?? "new",
    opts.filter ?? {}, opts.size ?? "3", opts.request ?? randomUUID(), 2, opts.generation ?? 0];
  const args = ["uuid","text[]","uuid","text","text","jsonb","text","uuid","integer","bigint"]
    .slice(0, opts.arity ?? 10).map((type, i) => "$"+(i+1)+"::"+type);
  const {rows} = await c.query("select public.start_training_session("+args.join(",")+") result", values.slice(0,args.length));
  return rows[0].result;
}

async function state(c: PoolClient, user: string) {
  return (await c.query(`select
    (select to_jsonb(a) from training_active_runs a where a.user_id=$1) active,
    (select jsonb_agg(s order by s.id) from training_sessions s where s.user_id=$1) sessions,
    (select jsonb_agg(m order by m.ordinal) from training_session_members m
      join training_active_runs a using(session_id) where a.user_id=$1) members,
    (select jsonb_agg(m order by m.ordinal) from training_session_exercise_members m
      join training_active_runs a using(session_id) where a.user_id=$1) exercises,
    (select jsonb_agg(e order by e.id) from user_card_action_events e where e.user_id=$1) actions,
    (select jsonb_agg(e order by e.id) from user_training_exercise_action_events e where e.user_id=$1) grades,
    (select jsonb_agg(b order by b.client_event_id) from training_session_action_bindings b where b.user_id=$1) bindings,
    (select jsonb_agg(p) from private.training_current_card_permits p where p.user_id=$1) permits,
    (select jsonb_agg(r order by r.request_id) from training_run_start_receipts r where r.user_id=$1) starts,
    (select to_jsonb(u) from user_settings u where u.user_id=$1) settings`,[user])).rows[0];
}

async function next(c: PoolClient, user: string, session: string) {
  return (await c.query("select get_next_training_session_card($1,$2) card",[user,session])).rows[0].card;
}

async function answer(c: PoolClient, user: string, session: string, card: {id:string; mode:string; stateRevision?:string}) {
  await actor(c,user,"service_role");
  const {rows} = await c.query(`select perform_platform_v2_card_action_as_principal(
    $1::uuid,'start-learning',$2::uuid,$3::text,$4::text,null,null,null,$5::uuid,null,'first_party',null,$6::uuid
  ) result`,[user,card.id,card.mode,card.stateRevision ?? "untracked",randomUUID(),session]);
  expect(rows[0].result.status).toBe("accepted");
  await actor(c,user);
}

async function rejects(c: PoolClient, action: () => Promise<unknown>, reason: RegExp) {
  await c.query("savepoint rejected_start");
  await expect(action()).rejects.toThrow(reason);
  await c.query("rollback to rejected_start; release rejected_start");
}

async function waitForLock(pool: Pool, pid: number) {
  for (let attempt=0; attempt<100; attempt++) {
    if ((await pool.query("select cardinality(pg_blocking_pids($1)) > 0 blocked",[pid])).rows[0].blocked) return;
    await new Promise(resolve => setTimeout(resolve,10));
  }
  throw new Error("expected concurrent start to wait on the active run");
}

(dbUrl ? describe : describe.skip)("atomic empty meaning replacement", () => {
  const pool = new Pool({connectionString:dbUrl});
  beforeAll(async () => { await runMigrations(pool); });
  afterAll(async () => { await pool.end(); });

  test("no phantom first run, stable empty retries, scoped keys, conflict checks and account cleanup", () =>
    withTransaction(pool, async c => {
      const user = randomUUID(), other = randomUUID(), request = randomUUID();
      await ensureUserWithSettings(c,user);
      await actor(c,user);
      const list=await pick(c);
      await c.query("set local role authenticated");
      expect(await start(c,user,{list,request})).toEqual(empty);
      await c.query("reset role");
      expect(await state(c,user)).toMatchObject({active:null,sessions:null,starts:null});
      await c.query("insert into word_list_items(list_id,word_id) values($1,$2)",[list,await insertWord(c,randomUUID())]);
      expect(await start(c,user,{list,request})).toEqual(empty);
      await rejects(c,()=>start(c,user,{list,request,size:"4"}),/idempotency_conflict/);
      await rejects(c,()=>start(c,other,{list,request}),/unauthorized/);
      await setup(c,other);
      expect(await start(c,other,{list,request})).toMatchObject({runStatus:"active",runGeneration:1});
      await c.query("delete from auth.users where id=$1",[user]);
      expect((await c.query("select 1 from private.empty_training_start_receipts where user_id=$1",[user])).rowCount).toBe(0);
    }));

  test("all RPC arities preserve answered and pending cards, then replace once on a successful new attempt", () =>
    withTransaction(pool, async c => {
      const user = randomUUID(), request = randomUUID();
      const list=await pick(c,await setup(c,user));
      const old = await start(c,user,{list});
      expect(old).toMatchObject({plannedTotal:3,runGeneration:1,runStatus:"active"});
      await answer(c,user,old.sessionId,await next(c,user,old.sessionId));
      const pending = await next(c,user,old.sessionId);
      await c.query("select acknowledge_current_training_card_v1($1,$2,$3,$4,1,'untracked')",
        [user,old.sessionId,pending.id,pending.mode]);
      const baseline = await state(c,user);
      expect(baseline.actions).toHaveLength(1);
      expect(baseline.bindings).toHaveLength(1);
      expect(baseline.permits).toHaveLength(1);
      const opts = {generation:1, list:await pick(c), request, cardFilter:"review", filter:{timezone:"Europe/Amsterdam"}};
      for (const arity of [7,8,9,10]) {
        expect(await start(c,user,{...opts, arity, request:arity===10?request:randomUUID()})).toEqual(empty);
        expect(await state(c,user)).toEqual(baseline);
      }
      expect(await start(c,user,{generation:1,list:await pick(c),mode:"definition-to-word",filter:{presentationMode:"word-in-context"}})).toEqual(empty);
      await rejects(c,()=>start(c,user,{generation:1,filter:{presentationMode:"word-in-context"}}),/word_context_requires_reverse_mode/);
      await rejects(c,()=>start(c,user,{generation:0}),/training_session_superseded/);
      await rejects(c,()=>start(c,user,{...opts,filter:{}}),/idempotency_conflict/);
      expect(await state(c,user)).toEqual(baseline);
      expect(await next(c,user,old.sessionId)).toEqual(pending);
      await answer(c,user,old.sessionId,pending);
      const success = {generation:1,list,request:randomUUID()};
      const replacement = await start(c,user,success);
      expect(replacement).toMatchObject({runStatus:"active",runGeneration:2,plannedTotal:1});
      expect(await start(c,user,success)).toEqual(replacement);
      const replaced = await state(c,user);
      expect(replaced.active.session_id).toBe(replacement.sessionId);
      expect(replaced.sessions).toContainEqual(expect.objectContaining({id:old.sessionId,superseded_by_session_id:replacement.sessionId}));
      expect(replaced.actions).toHaveLength(2);
      expect(await start(c,user,opts)).toEqual(empty);
      await rejects(c,()=>start(c,user,{...opts,size:"7"}),/idempotency_conflict/);
      expect(await state(c,user)).toEqual(replaced);
    }));

  test("a planner failure after the active-run trigger keeps the old run and permits a retry", () =>
    withTransaction(pool,async c => {
      const user = randomUUID();
      const list = await pick(c,await setup(c,user));
      await start(c,user,{list});
      const baseline = await state(c,user);
      const attempt = {generation:1,request:randomUUID(),list};
      await c.query(`savepoint fault;
        create function pg_temp.reject_member() returns trigger language plpgsql as $$
          begin raise exception 'test_member_insert_failed'; end $$;
        create trigger reject_test_member before insert on training_session_members
          for each row execute function pg_temp.reject_member()`);
      await rejects(c,()=>start(c,user,attempt),/test_member_insert_failed/);
      expect(await state(c,user)).toEqual(baseline);
      await c.query("rollback to fault");
      expect(await start(c,user,attempt)).toMatchObject({runStatus:"active",runGeneration:2});
    }));

  test("a partially answered exercise keeps its next target and accepts the next grade", () =>
    withTransaction(pool,async c => {
      const user=randomUUID();
      await createIdiomFixture(c,user);
      await actor(c,user);
      const session=(await c.query(`select start_platform_v2_idiom_training_session(
        $1,'mixed','2',$2,null,'curated','both','{}',2,0) result`, [user,randomUUID()])).rows[0].result;
      expect(session.plannedTotal).toBe(2);
      const read = async () => (await c.query("select read_platform_v2_idiom_training_session_next($1,$2) item",[user,session.sessionId])).rows[0].item;
      const grade = async () => {
        const card=await read();
        expect(card.status).toBe("ready");
        await actor(c,user,"service_role");
        const result=(await c.query(`select perform_platform_v2_idiom_exercise_action_as_principal_v1(
          $1,$2::uuid,'untracked','success',$3::uuid,$4,$5::uuid,null::jsonb) result`,
        [user,card.targetId,randomUUID(),card.direction,session.sessionId])).rows[0].result;
        expect(result.status).toBe("accepted");
        await actor(c,user);
      };
      await grade();
      const pending=await read(), baseline=await state(c,user);
      expect(baseline.grades).toHaveLength(1);
      expect(await start(c,user,{generation:1,list:await pick(c),mode:"definition-to-word",filter:{presentationMode:"word-in-context"}})).toEqual(empty);
      expect(await state(c,user)).toEqual(baseline);
      expect(await read()).toMatchObject({targetId:pending.targetId,status:"ready"});
      await grade();
      expect((await state(c,user)).grades).toHaveLength(2);
    }));

  test("a previously saved translation still has its original exercise queue", () =>
    withTransaction(pool,async c => {
      const user = randomUUID();
      const session = await createSavedSentenceRun(c,user);
      await actor(c,user);
      const read = async () => (await c.query("select read_platform_v2_translation_training_session_next($1,$2) item",
        [user,session.sessionId])).rows[0].item;
      const pending = await read(), baseline = await state(c,user);
      expect(pending.status).toBe("ready");
      expect(await start(c,user,{generation:1,list:await pick(c)})).toEqual(empty);
      expect(await state(c,user)).toEqual(baseline);
      expect(await read()).toMatchObject({targetId:pending.targetId,status:"ready"});
    }));

  test("serializes an empty start with a grade, a duplicate, and a competing nonempty start", async () => {
    const user = randomUUID();
    const a=await pool.connect(), b=await pool.connect();
    const pid=(await b.query("select pg_backend_pid() pid")).rows[0].pid;
    let ids:string[]=[];
    const begin = async (c:PoolClient) => {
      await c.query("begin; set local statement_timeout = '4s'");
      await actor(c,user);
    };
    try {
      await begin(a);
      ids = await setup(a,user);
      const old = await start(a,user);
      const card = await next(a,user,old.sessionId);
      const baseline=await state(a,user);
      await a.query("commit");
      const opts={generation:1,request:randomUUID(),cardFilter:"review"};
      await begin(a);
      await begin(b);
      expect(await start(a,user,opts)).toEqual(empty);
      const grade=answer(b,user,old.sessionId,card);
      await waitForLock(pool,pid);
      await a.query("commit");
      await grade;
      expect((await state(b,user)).actions).toHaveLength(1);
      await b.query("rollback");
      expect(await state(a,user)).toEqual(baseline);

      await begin(a);
      await begin(b);
      const retry={...opts,request:randomUUID()};
      expect(await start(a,user,retry)).toEqual(empty);
      const duplicate=start(b,user,retry);
      await waitForLock(pool,pid);
      await a.query("commit");
      expect(await duplicate).toEqual(empty);
      expect(await state(b,user)).toEqual(baseline);
      const winner=await start(b,user,{generation:1});
      expect(winner.runGeneration).toBe(2);
      await begin(a);
      const pidA = (await a.query("select pg_backend_pid() pid")).rows[0].pid;
      const stale = rejects(a,()=>start(a,user,{...opts,request:randomUUID()}),/training_session_superseded/);
      await waitForLock(pool,pidA);
      await b.query("commit");
      await stale;
      expect(await start(a,user,opts)).toEqual(empty);
      expect((await state(a,user)).active.session_id).toBe(winner.sessionId);
      await a.query("rollback");
    } finally {
      await a.query("rollback");
      await b.query("rollback");
      try {
        await a.query("begin");
        await a.query("delete from training_run_start_receipts where user_id=$1",[user]);
        await a.query("delete from auth.users where id=$1",[user]);
        await a.query("delete from word_entries where id=any($1::uuid[])",[ids]);
        await a.query("commit");
      } finally {
        await a.query("rollback");
        a.release();
        b.release();
      }
    }
  }, 15000);
});
