import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, test } from "vitest";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const dbUrl = getDbUrl();

async function dictionary(client: PoolClient, userId: string, name: string) {
  const { rows: [row] } = await client.query(`insert into dictionaries(language_code,slug,name,kind,visibility,minimum_subscription_tier,schema_key,schema_version)
    values('nl',$1,$2,'curated','shared','free',(public.dictionary_source_settings_v1()->>'schemaKeyV1'),1) returning id`, [`${name}-${randomUUID()}`, name]);
  await client.query(`insert into dictionary_entitlements(dictionary_id,subject_type,subject_key,permission) values($1,'user',$2,'read')`, [row.id, userId]);
  return row.id as string;
}
async function entry(client: PoolClient, dictionaryId: string, headword: string) {
  const { rows: [row] } = await client.query(`insert into word_entries(dictionary_id,language_code,headword,part_of_speech,is_nt2_2000,raw)
    values($1,'nl',$2,'bn',false,'{}'::jsonb) returning id`, [dictionaryId, `${headword}-${randomUUID()}`]);
  return row.id as string;
}
async function card(client: PoolClient, userId: string, entryId: string, mode: string, next: string) {
  await client.query(`insert into user_card_status(user_id,entry_id,card_type_id,fsrs_enabled,fsrs_reps,next_review_at)
    values($1,$2,$3,true,1,now()+$4::interval)`, [userId, entryId, mode, next]);
}

describe.skipIf(!dbUrl)("linked review schedules", () => {
  const pool = new Pool({ connectionString: dbUrl });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  for (const probe of ["linked-learning-sources", "training-link-answers", "training-link-exclusions", "training-presentation"]) {
    test(probe, async () => {
      const user = randomUUID();
      await withTransaction(pool, async client => {
        await ensureUserWithSettings(client, user);
        const source = await dictionary(client, user, "source");
        const target = await dictionary(client, user, "target");
        const from = await entry(client, source, "original");
        const to = await entry(client, target, "linked");
        const other = await entry(client, source, "other");
        for (const id of probe === "linked-learning-sources" ? [other] : [from, to, other]) {
          await card(client, user, id, "word-to-definition", "-1 hour");
        }
        await client.query(`insert into private.training_links(user_id,source_entry_id,target_entry_id,run_id)
          values($1,$2,$3,gen_random_uuid())`, [user, from, to]);
        if (probe === "linked-learning-sources") {
          await client.query("update private.training_links set use_in_collections=true where user_id=$1", [user]);
        }
        // Use the fixture transaction in place of the standalone psql wrapper.
        const sql = readFileSync(resolve("../../db/tests", probe + "-dev.sql"), "utf8");
        const body = sql.match(/^BEGIN;([\s\S]+)^ROLLBACK;\s*$/m);
        if (!body) throw new Error("Missing SQL test transaction");
        await client.query(body[1]);
      }, user);
    }, 60_000);
  }
});
