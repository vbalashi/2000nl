import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
(url ? describe : describe.skip)("assistant addition to an existing collection", () => {
  const pool = new Pool({connectionString:url});
  beforeAll(() => runMigrations(pool));
  afterAll(() => pool.end());

  test("commits up to 100 exact meanings atomically and returns stable counts", async () => withTransaction(pool, async client => {
    const learner = randomUUID(), outsider = randomUUID();
    await ensureUserWithSettings(client, learner);
    await ensureUserWithSettings(client, outsider);
    await client.query(`insert into private.manual_premium_grants(request_id,user_id,operator_id,granted_at,valid_until,reason)
      values(gen_random_uuid(),$1,$2,now(),now()+interval '1 day','Collection fixture')`,[learner,outsider]);
    async function identify(user: string) {
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    }
    await identify(outsider);
    const foreign = (await client.query("select (create_user_word_list($1,'Received',null,'nl','nl')->>'id')::uuid id", [outsider])).rows[0].id;
    const foreignEntry = (await client.query("select create_user_dictionary_entry($1,null,$2) id",
      [outsider, {headword:"vreemd",definition:"test",languageCode:"nl"}])).rows[0].id;
    await identify(learner);
    const collection = (await client.query("select (create_user_word_list($1,'Practice',null,'nl','nl')->>'id')::uuid id", [learner])).rows[0].id;
    await client.query("set local role authenticated");
    const bank = (await client.query("select save_personal_article_v1('nl','bank','zn',$1::jsonb) ids",
      [JSON.stringify([{definition:"a seat"},{definition:"a financial institution"}])])).rows[0].ids as string[];
    const extra = (await client.query(`
      select create_user_dictionary_entry($1,null,jsonb_build_object(
        'headword','woord'||n,'definition','meaning '||n,'languageCode','nl')) id from generate_series(3,101) n
    `,[learner])).rows.map(row => row.id);
    const meanings = [...bank,...extra];
    const add = async (target: string, operation: string, ids: readonly string[]) =>
      (await client.query("select add_assistant_collection_meanings_v1($1,$2,'nl',$3) receipt",
        [operation,target,ids])).rows[0].receipt;
    const op = randomUUID();
    const receipt = (addedCount: number, existingCount: number) => ({collectionId:collection,addedCount,existingCount});
    expect(await add(collection,op,[meanings[1]])).toEqual(receipt(1,0));
    const exact = async () => {
      await client.query("reset role");
      const rows = (await client.query("select word_id from user_word_list_items where list_id=$1 order by word_id",
        [collection])).rows.map(row => row.word_id);
      await client.query("set local role authenticated");
      return rows;
    };
    expect(await exact()).toEqual([meanings[1]]);
    for (const [target,operation,ids,error] of [
      [foreign,randomUUID(),[meanings[0]],/collection_unavailable/],
      [collection,randomUUID(),[meanings[100],foreignEntry],/not_accessible/],
      [collection,randomUUID(),meanings,/invalid_selection/],
      [collection,op,[meanings[0]],/selection_conflict/],
    ] as const) {
      await client.query("savepoint before_failure");
      await expect(add(target,operation,ids)).rejects.toThrow(error);
      await client.query("rollback to savepoint before_failure");
      expect(await exact()).toEqual([meanings[1]]);
    }
    expect(await add(collection,randomUUID(),[meanings[1],meanings[1],...meanings.slice(2,5)])).toEqual(receipt(3,1));
    expect(await add(collection,randomUUID(),meanings.slice(5,15))).toEqual(receipt(10,0));
    const bulkOperation = randomUUID();
    const batch = meanings.slice(0,100);
    expect(await add(collection,bulkOperation,batch)).toEqual(receipt(86,14));
    expect(await add(collection,bulkOperation,[...batch].reverse())).toEqual(receipt(86,14));
    expect(await add(collection,randomUUID(),batch)).toEqual(receipt(0,100));
    expect(await exact()).toEqual([...batch].sort());

    await client.query("reset role");
    const shared = (await client.query(`insert into private.collection_sharing_roots(owner_user_id,collection_id,is_open)
      values($1,$2,true) returning id,access_lifetime`,[learner,collection])).rows[0];
    await client.query(`insert into private.collection_sharing_subscriptions(user_id,root_id,access_lifetime)
      values($1,$2,$3)`,[outsider,shared.id,shared.access_lifetime]);
    await client.query("set local role authenticated");
    await client.query("savepoint before_failure");
    await expect(add(collection,randomUUID(),[meanings[100]])).rejects.toThrow("collection_audience_confirmation_required");
    await client.query("rollback to savepoint before_failure");
    await identify(outsider);
    const received = (await client.query("select read_personal_collection_catalog_v2('Practice','name','all',null,'nl',null,10,'received') page")).rows[0].page;
    expect(received.collections).toEqual([expect.objectContaining({id:collection,ownership:"received"})]);
    await client.query("savepoint before_failure");
    await expect(add(collection,randomUUID(),[foreignEntry])).rejects.toThrow("collection_unavailable");
    await client.query("rollback to savepoint before_failure");
    expect(await exact()).toEqual([...batch].sort());
  }));
});
