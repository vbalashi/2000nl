import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
(url ? describe : describe.skip)("assistant progress selection", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool));
  afterAll(() => pool.end());

  test("respects ownership, collection, language and both rated histories", async () => withTransaction(pool, async client => {
    const owner = randomUUID(), other = randomUUID();
    async function entry(user: string, word: string) {
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
      return (await client.query("select create_user_dictionary_entry($1,null,$2) id",
        [user, {headword: word, languageCode: "nl", definition: word}])).rows[0].id;
    }
    for (const id of [owner, other]) await ensureUserWithSettings(client, id);
    const fresh = await entry(owner, "bank"), reviewed = await entry(owner, "huis");
    const foreign = await entry(other, "private");
    const dictionaries = (await client.query<{dictionary_id: string}>(
      "select distinct dictionary_id from word_entries where id=any($1::uuid[])",
      [[fresh, reviewed, foreign]],
    )).rows.map(row => row.dictionary_id);
    const list = (await client.query("insert into user_word_lists(user_id,name) values($1,'QA') returning id",[owner])).rows[0].id;
    await client.query("insert into user_word_list_items(list_id,word_id) values($1,$2)",[list, fresh]);
    const read = async (material: unknown = null, language = "nl") => (await client.query(
      "select * from assistant_unpractised_v1($1,$2,$3,$4,$5)",
      [owner, language, dictionaries, {parts:[],article:null}, material])).rows;
    const review = (user: string, id: string) => client.query(
      "insert into user_review_log(user_id,word_id,mode,grade,review_type) values($1,$2,'word-to-definition',1,'new')", [user,id]);
    await review(other, fresh);
    expect((await read()).map(row=>row.entryId)).toEqual([fresh, reviewed]);
    expect(await read({kind:"collection",collectionType:"user",id:list})).toMatchObject([{entryId:fresh}]);
    expect(await read(null,"de")).toEqual([]);
    await review(owner, reviewed);
    expect(await read()).toMatchObject([{entryId:fresh, word:"bank"}]);
    const node = randomUUID();
    await client.query(`insert into private.platform_v2_content_nodes(id,entry_id,kind,binding_state,first_source_revision,last_source_revision,source_text_fingerprint,diagnostic_locator,canonical_source_text)
      values($1,$2,'example','active','v1','v1','fingerprint','test','example')`,[node,fresh]);
    const target = (await client.query(`insert into private.platform_v2_training_exercise_targets(entry_id,content_node_id,family,direction,source_revision,source_text_fingerprint)
      values($1,$2,'translation','recall','v1','fingerprint') returning id`,[fresh,node])).rows[0].id;
    const event = (action: string, result: string|null) => client.query(
      "insert into user_training_exercise_action_events(user_id,target_id,action,result,client_event_id,action_payload_hash) values($1,$2,$3,$4,$5,'fixture')",
      [owner,target,action,result,randomUUID()]);
    await event("record-view",null);
    expect(await read()).toHaveLength(1);
    await event("review-exercise","fail");
    expect(await read()).toEqual([]);
    expect((await client.query("select has_function_privilege('authenticated','assistant_unpractised_v1(uuid,text,uuid[],jsonb,jsonb)','execute') allowed")).rows[0].allowed).toBe(false);
  }));
});
