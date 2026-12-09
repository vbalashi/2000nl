import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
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
      const owner = randomUUID();
      const request = randomUUID();
      await ensureUserWithSettings(client, owner);
      await client.query("insert into public.admin_operators(email,user_id,is_active,permissions) values($1,$2,true,private.admin_owner_permissions_v1())", [`test-${owner}@example.test`, owner]);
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
});
