import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
(url ? describe : describe.skip)("assistant collection confirmation", () => {
  const pool = new Pool({connectionString:url});
  beforeAll(()=>runMigrations(pool));
  afterAll(()=>pool.end());

  test("saves exact IDs once and rolls back an inaccessible selection", async()=>withTransaction(pool,async client=>{
    const learner = randomUUID(), outsider = randomUUID();
    async function entry(owner:string) {
      await ensureUserWithSettings(client,owner);
      await client.query("select set_config('request.jwt.claim.sub',$1,true)",[owner]);
      return (await client.query("select create_user_dictionary_entry($1,null,$2) id",
        [owner,{headword:randomUUID(),languageCode:"nl",definition:"test"}])).rows[0].id;
    }
    const foreign = await entry(outsider), first = await entry(learner), second = await entry(learner);
    const command = (operation:string,name:string,ids:string[])=>client.query(
      "select create_assistant_collection_v1($1,$2,'nl',$3) id",[operation,name,ids]);
    await client.query("set local role authenticated");
    const op = randomUUID();
    const id = (await command(op,"First",[second,first])).rows[0].id;
    expect((await command(op,"First",[second,first])).rows[0].id).toBe(id);
    await client.query("reset role");
    expect((await client.query("select word_id from user_word_list_items where list_id=$1",[id])).rows.map(r=>r.word_id).sort()).toEqual([first,second].sort());
    await client.query("set local role authenticated");
    for (const [ids,operation,error] of [
      [[first],op,/selection_conflict/], [[],randomUUID(),/invalid_selection/], [[first,foreign],randomUUID(),/not_accessible/]
    ] as const) {
      await client.query("savepoint before_failure");
      await expect(command(operation,"Second",[...ids])).rejects.toThrow(error);
      await client.query("rollback to savepoint before_failure");
    }
    await client.query("reset role");
    expect((await client.query("select id from user_word_lists where user_id=$1 and name='Second'",[learner])).rows).toEqual([]);
  }));
});
