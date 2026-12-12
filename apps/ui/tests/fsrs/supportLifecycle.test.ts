import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();

async function addOwner(client: PoolClient) {
  const owner = randomUUID();
  await ensureUserWithSettings(client, owner);
  await client.query(
    "insert into public.admin_operators(email,user_id,is_active,permissions) values($1,$2,true,private.admin_owner_permissions_v1())",
    [`test-${owner}@example.test`, owner],
  );
  return owner;
}

describe.skipIf(!url)("Support lifecycle", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(async () => { await runMigrations(pool); }, 180000);
  afterAll(async () => { await pool.end(); });

  it("extends only unexpired pre-existing requests when DB434 is applied", async () => {
    const migration = readFileSync(resolve("../../db/migrations/434_support_lifecycle.sql"), "utf8");
    const backfill = migration.match(/UPDATE public[.]support_requests\s+SET expires_at[^;]+;/)?.[0];
    if (!backfill) throw new Error("Missing DB434 retention backfill");
    await withTransaction(pool, async client => {
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      await client.query(`insert into public.support_requests(id,description,created_at,expires_at) values
        ($1,'expired',now()-interval '100 days',now()-interval '10 days'),
        ($2,'current',now()-interval '10 days',now()+interval '80 days'),
        ($3,'extended',now()-interval '10 days',now()+interval '400 days')`, ids);
      await client.query(backfill);
      const { rows } = await client.query(`select description, extract(day from expires_at-now())::int as days
        from public.support_requests where id=any($1::uuid[]) order by description`, [ids]);
      expect(rows).toEqual([
        {description:"current",days:355}, {description:"expired",days:-10}, {description:"extended",days:400},
      ]);
    });
  });

  it("retains a new request for 365 days and records one answer for the current lease", async () => {
    await withTransaction(pool, async client => {
      const owner = await addOwner(client);
      const request = randomUUID();
      const parent = await client.query("insert into public.support_requests(id,description) values ($1,'Synthetic test') returning expires_at - created_at = interval '365 days' as retained", [request]);
      expect(parent.rows[0].retained).toBe(true);
      const params = [request, randomUUID(), "Synthetic question", owner, randomUUID(), null, "fixture"];
      const start = () => client.query("select public.start_support_request_run_v1($1,$2,$3,$4,$5,$6,$7) as run", params);
      const { id } = (await start()).rows[0].run;
      expect((await start()).rows[0].run.id).toBe(id);
      const { rows: [claim] } = await client.query("update public.support_request_runs set started_at=statement_timestamp(),status='running' where id=$1 returning started_at::text as lease", [id]);
      const complete = (lease: string) => client.query("select public.complete_support_request_run_v1($1,$2,'Synthetic reply',null,'owner','Synthetic question?') as run", [id,lease]);
      expect((await complete("2000-01-01T00:00:00Z")).rows[0].run).toBeNull();
      expect((await complete(claim.lease)).rows[0].run.status).toBe("completed");
      expect((await complete(claim.lease)).rows[0].run).toBeNull();
      const events = await client.query("select kind from public.support_request_events where request_id=$1 and kind in ('owner_message','agent_response') order by kind", [request]);
      expect(events.rows.map(row => row.kind)).toEqual(["agent_response","owner_message"]);
      const state = await client.query("select status,waiting_for_actor from public.support_requests where id=$1", [request]);
      expect(state.rows[0]).toEqual({status:"waiting_for_reply",waiting_for_actor:"owner"});
      await client.query("update public.support_requests set expires_at=now()-interval '1 second' where id=$1", [request]);
      expect((await start()).rows[0].run).toBeNull();
    });
  });

  it.each([
    ["Cyrillic characters", "я".repeat(8000)],
    ["four-byte characters", "😀".repeat(6000)],
    ["characters escaped by JSON", "\u0001".repeat(12000)],
  ])("completes exactly once and keeps the full reply containing %s", async (_label, reply) => {
    await withTransaction(pool, async client => {
      const owner = await addOwner(client);
      const request = randomUUID();
      await client.query("insert into public.support_requests(id,description) values ($1,'Synthetic test')", [request]);
      const { rows: [{ run }] } = await client.query(
        "select public.start_support_request_run_v1($1,$2,$3,$4,$5,null,'fixture') as run",
        [request, randomUUID(), "Synthetic question", owner, randomUUID()],
      );
      const { rows: [{ lease }] } = await client.query(
        "update public.support_request_runs set started_at=statement_timestamp(),status='running' where id=$1 returning started_at::text as lease",
        [run.id],
      );
      const complete = () => client.query(
        "select public.complete_support_request_run_v1($1,$2,$3,null,'owner','Synthetic follow-up?') as run",
        [run.id, lease, reply],
      );
      expect((await complete()).rows[0].run).toMatchObject({ status: "completed", agent_response: reply });
      expect((await complete()).rows[0].run).toBeNull();
      const { rows: events } = await client.query(
        "select kind,payload,octet_length(payload::text) as bytes from public.support_request_events where request_id=$1",
        [request],
      );
      expect(events.filter(event => event.kind === "agent_response")).toEqual([
        { kind: "agent_response", payload: { run_id: run.id, text: reply }, bytes: expect.any(Number) },
      ]);
      expect(events.find(event => event.kind === "agent_response")?.bytes).toBeGreaterThan(16000);
      expect(events.filter(event => event.kind === "waiting_changed")).toHaveLength(1);
    });
  });

  it("keeps a full owner message at the four-byte character limit", async () => {
    await withTransaction(pool, async client => {
      const owner = await addOwner(client);
      const request = randomUUID();
      const message = "📝".repeat(4000);
      await client.query("insert into public.support_requests(id,description) values ($1,'Synthetic test')", [request]);
      const { rows: [{ run }] } = await client.query(
        "select public.start_support_request_run_v1($1,$2,$3,$4,$5,null,'fixture') as run",
        [request, randomUUID(), message, owner, randomUUID()],
      );
      const { rows } = await client.query(
        "select payload from public.support_request_events where request_id=$1 and kind='owner_message'",
        [request],
      );
      expect(rows).toEqual([{ payload: { run_id: run.id, text: message } }]);
    });
  });

  it.each([
    ["evidence_added", { label: "Synthetic evidence", result: "z".repeat(16000) }],
    ["agent_response", { run_id: randomUUID(), text: "😀".repeat(12001) }],
    ["agent_response", { run_id: randomUUID(), text: "😀".repeat(6000), extra: true }],
  ])("rejects oversized %s payloads outside the conversation contract", async (kind, payload) => {
    await withTransaction(pool, async client => {
      const request = randomUUID();
      await client.query("insert into public.support_requests(id,description) values ($1,'Synthetic test')", [request]);
      await expect(client.query(`
        insert into public.support_request_events(request_id, kind, actor_role, actor_label, payload)
        values ($1, $2, 'agent', 'Support', $3)
      `, [request, kind, payload])).rejects.toMatchObject({
        code: "23514", constraint: "support_request_events_payload_check",
      });
    });
  });

  it("replays only the original owner and normalized message without adding conversation or audit rows", async () => {
    await withTransaction(pool, async client => {
      const owner = await addOwner(client);
      const otherOwner = await addOwner(client);
      const request = randomUUID();
      const key = randomUUID();
      await client.query("insert into public.support_requests(id,description) values ($1,'Synthetic test')", [request]);
      const start = async (operator: string, message: string, idempotencyKey = key) => {
        const { rows: [{ run }] } = await client.query(
          "select public.start_support_request_run_v1($1,$2,$3,$4,$5,null,'fixture') as run",
          [request, idempotencyKey, message, operator, randomUUID()],
        );
        return run;
      };
      const original = await start(owner, " Original message ");
      expect(original).toMatchObject({ owner_user_id: owner, owner_message: "Original message", status: "queued" });
      expect(await start(owner, "Original message")).toEqual(original);
      expect(await start(owner, "Changed message")).toEqual({ error: "idempotency_conflict" });
      expect(await start(otherOwner, "Original message")).toEqual({ error: "idempotency_conflict" });
      await client.query("update public.support_requests set status='closed' where id=$1", [request]);
      expect(await start(owner, "Original message")).toEqual(original);
      expect(await start(owner, "New message", randomUUID())).toEqual({ error: "request_not_active" });
      const { rows: [counts] } = await client.query(`
        select (select count(*)::int from public.support_request_runs where request_id=$1) as runs,
          (select count(*)::int from public.support_request_events where request_id=$1 and kind='owner_message') as messages,
          (select count(*)::int from public.admin_audit_events where target_type='support_request' and target_id=$1::text) as audit
      `, [request]);
      expect(counts).toEqual({ runs: 1, messages: 1, audit: 1 });
    });
  });

  it("requires the exact candidate ID and numeric revision before applying any decision or status change", async () => {
    await withTransaction(pool, async client => {
      const owner = await addOwner(client);
      const request = randomUUID();
      const candidateId = randomUUID();
      await client.query("insert into public.support_requests(id,description) values ($1,'Synthetic test')", [request]);
      await client.query(`
        insert into public.support_request_candidates(id,request_id,revision,state,summary,commit_sha,issue_url,test_evidence,created_by)
        values ($1,$2,1,'ready','Synthetic candidate',repeat('a',40),'https://github.com/example/example/issues/1','["ok"]',$3)
      `, [candidateId, request, owner]);
      const decide = async (identity: { candidateId?: string | null; revision?: number | string | null }) => {
        const { rows: [{ result }] } = await client.query(
          "select public.update_support_request_v2($1,$2,'owner','Owner',$3,$4,null,'fixture') as result",
          [request, { candidateDecision: { decision: "accept", ...identity }, status: "closed" }, owner, randomUUID()],
        );
        return result;
      };
      for (const identity of [
        {}, { candidateId }, { revision: 1 }, { candidateId: null, revision: null },
        { candidateId: randomUUID(), revision: 1 }, { candidateId, revision: 2 }, { candidateId, revision: "1" },
      ]) {
        expect(await decide(identity)).toEqual({ error: "stale_candidate" });
      }
      const { rows: [state] } = await client.query(`
        select r.status,c.decision,
          (select count(*)::int from public.support_request_events where request_id=r.id) as events,
          (select count(*)::int from public.admin_audit_events where target_type='support_request' and target_id=r.id::text) as audit
        from public.support_requests r join public.support_request_candidates c on c.request_id=r.id
        where r.id=$1
      `, [request]);
      expect(state).toEqual({ status: "new", decision: null, events: 0, audit: 0 });
      expect(await decide({ candidateId, revision: 1 })).toMatchObject({
        item: { status: "closed" },
        candidate: { id: candidateId, revision: 1, decision: "accepted" },
      });
    });
  });
});
