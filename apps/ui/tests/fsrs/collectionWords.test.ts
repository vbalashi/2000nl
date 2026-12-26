import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();

async function signIn(client: PoolClient, learner: string) {
  await ensureUserWithSettings(client, learner);
  const session = randomUUID();
  await client.query("insert into auth.sessions(id,user_id) values($1,$2)", [session, learner]);
  await client.query("select set_config('request.jwt.claim.session_id',$1,true)", [session]);
}

async function makeList(client: PoolClient, user: string, ids: string[]) {
  const list = (await client.query(
    "insert into user_word_lists(user_id,name,language_code) values($1,$2,'nl') returning id",
    [user, randomUUID()],
  )).rows[0].id;
  await client.query("insert into user_word_list_items(list_id,word_id) select $1,unnest($2::uuid[])", [list, ids]);
  return list;
}

describe.skipIf(!url)("Collection words and knowledge", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(async () => runMigrations(pool), 120000);
  afterAll(async () => pool.end());

  test("requires a first-party session, returns no projection after revocation and isolates shared meanings", async () => {
    const learner = randomUUID(), author = randomUUID();
    await withTransaction(pool, async client => {
      const read = async (id: string, kind: string) => (await client.query(
        "select read_collection_words_v1($1,$2,'nl',false) value", [id,kind])).rows[0].value;
      await client.query("savepoint missing_session");
      await expect(read(randomUUID(), "user")).rejects.toThrow("unauthorized");
      await client.query("rollback to savepoint missing_session");
      const grants = (await client.query(`select
        has_function_privilege('authenticated','public.read_collection_words_v1(uuid,text,text,boolean)','EXECUTE') as allowed,
        has_function_privilege('anon','public.read_collection_words_v1(uuid,text,text,boolean)','EXECUTE') as anonymous,
        has_function_privilege('service_role','public.read_meaning_knowledge_v1(uuid[],text)','EXECUTE') as service,
        has_function_privilege('authenticated','private.meaning_knowledge_v1(uuid,uuid[],text)','EXECUTE') as internal`)).rows[0];
      expect(grants).toEqual({allowed:true, anonymous:false, service:false, internal:false});
      await signIn(client, learner);
      await ensureUserWithSettings(client, author);
      const own = await makeList(client, learner, []);
      expect(await read(own, "user")).toMatchObject({total:0,known:0,started:0,words:[]});
      expect(await read(own, "received")).toBeNull();
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [author]);
      const shared = (await client.query("select create_user_dictionary_entry($1,null,$2) id",
        [author, {languageCode:"nl",headword:"fiets",definition:"Bicycle"}])).rows[0].id;
      const hidden = (await client.query("select create_user_dictionary_entry($1,null,$2) id",
        [author, {languageCode:"nl",headword:"fietsen",definition:"To cycle"}])).rows[0].id;
      const list = await makeList(client, author, [shared]);
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [learner]);
      expect(await read(list, "received")).toBeNull();
      const root = (await client.query(`insert into private.collection_sharing_roots(owner_user_id,collection_id,is_open)
        values($1,$2,true) returning id,access_lifetime`, [author,list])).rows[0];
      await client.query(`insert into private.collection_sharing_subscriptions(user_id,root_id,access_lifetime)
        values($1,$2,$3)`,[learner,root.id,root.access_lifetime]);
      expect(await read(list, "user")).toBeNull();
      expect(await read(list, "received")).toMatchObject({total:1, known:0, words:[{id:shared,word:"fiets"}]});
      const batch = async () => (await client.query("select read_meaning_knowledge_v1($1,'nl') value",[[shared,hidden]])).rows[0].value;
      expect(await batch()).toEqual([{id:shared, learningId:shared, known:false}]);
      await client.query("update private.collection_sharing_roots set is_open=false where id=$1",[root.id]);
      expect(await read(list, "received")).toBeNull();
      expect(await batch()).toEqual([]);
    }, learner);
  });

  test("deduplicates linked schedules and passes exact directional progress to Words, Training and Game", async () => {
    const learner = randomUUID();
    await withTransaction(pool, async client => {
      await signIn(client, learner);
      const add = async (word: string, definition: string) => {
        const id = (await client.query("select create_user_dictionary_entry($1,null,$2) id",
          [learner, {languageCode:"nl",headword:word,definition}])).rows[0].id;
        await client.query("select refresh_dictionary_search_document($1,2)",[id]);
        return id;
      };
      const a = await add("bank", "Zitmeubel"), b = await add("bankier", "Geld"), linked = await add("bankje", "Andere editie");
      const list = await makeList(client, learner, [linked,a,b]);
      const read = async (summary = false) => (await client.query(
        "select read_collection_words_v1($1,'user','nl',$2) value", [list,summary])).rows[0].value;
      await client.query(`insert into private.training_links(user_id,source_entry_id,target_entry_id,run_id,use_in_collections)
        values($1,$2,$3,gen_random_uuid(),true)`,[learner,linked,a]);
      await client.query(`insert into user_card_status(user_id,entry_id,card_type_id,fsrs_enabled,hidden,fsrs_stability)
        select $1,entry_id,mode,true,false,graduation_threshold from training_scenarios
        cross join (values ($2::uuid,'word-to-definition'),($3::uuid,'definition-to-word')) s(entry_id,mode)
        where id='understanding'`, [learner,a,b]);
      expect(await read(true)).toEqual({id:list,kind:"user",language:"nl",total:2,known:0,started:2});
      for (const sort of ["count","name","recent"]) {
        const catalog = (await client.query(
          "select read_personal_collection_catalog_v2('',$1,'all',null,'nl',null,20,'owned') page",[sort])).rows[0].page;
        expect(catalog.collections).toContainEqual(expect.objectContaining({id:list,itemCount:2}));
      }
      await client.query("set local request.jwt.claim.role='service_role'");
      await client.query(`select perform_platform_v2_card_action_as_principal($1,'mark-known',$2,
        'definition-to-word','untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid)`,[learner,a]);
      await client.query("set local request.jwt.claim.role='authenticated'");
      expect(await read()).toMatchObject({total:2,known:1,started:2,words:[{id:a,known:true},{id:b,known:false}]});
      const progress = (await client.query("select get_word_progress_v1('nl','{}',null,$1) value",[list])).rows[0].value;
      expect(progress).toHaveLength(2);
      expect(progress).toEqual(expect.arrayContaining([expect.objectContaining({id:a,direct:2,reverse:3})]));
      const material = {kind:"collection",collectionType:"user",id:list};
      const readWords = async (projection: object) => (await client.query(
        "select lookup_platform_v2_library_material_entries($1,'','nl',null,null,10,50,'{}',$2) value",
        [learner,{...material,...projection}])).rows[0].value;
      expect((await readWords({progress:"known"})).items.map((item:{id:string}) => item.id)).toEqual([a]);
      expect((await readWords({progress:"remaining"})).items.map((item:{id:string}) => item.id)).toEqual([b]);
      expect((await readWords({progress:"all",contains:"GELD"})).items.map((item:{id:string}) => item.id)).toEqual([b]);
      expect((await readWords({progress:"all",contains:"%"})).items).toEqual([]);
      expect((await readWords({progress:"wrong"})).error).toBe("invalid_material_scope");
      const category = (await client.query(
        "select search_library_category_v1($1,'bank','nl',null,'{}',$2,'headwords',100,null) value",
        [learner,{...material,progress:"remaining"}])).rows[0].value;
      expect(category.groups[0].items.map((item:{entry:{id:string}}) => item.entry.id)).toEqual([b]);
      const filter = {librarySelection:{languageCode:"nl",query:"",category:"headwords",progress:"remaining",contains:"geld"}};
      expect((await client.query(`select entry_id from private.training_library_selection_entry_ids_v1($1,$2,'user',$3)`,
        [learner,list,filter])).rows).toEqual([{entry_id:b}]);
      const game = (await client.query("select word_games_scope_v1($1,'{}',true,'',null,'{}',$2) value",
        [[a,b,linked],{...material,progress:"remaining"}])).rows[0].value;
      expect(game).toEqual({entryIds:[b],meaningCount:1,articleCount:1,total:1});
      await client.query("delete from user_word_list_items where list_id=$1 and word_id=$2",[list,a]);
      expect(await read()).toMatchObject({total:2,known:1,words:expect.arrayContaining([expect.objectContaining({id:linked,known:true})])});
      await client.query("update private.training_links set use_in_collections=false where user_id=$1",[learner]);
      expect(await read()).toMatchObject({total:1,known:0,words:[{id:b}]});
    },learner);
  });

  test("counts the entire editorial list before presentation and excludes disabled dictionaries", async () => {
    const learner = randomUUID();
    await withTransaction(pool, async client => {
      await signIn(client, learner);
      const dictionary = (await client.query(`insert into dictionaries(language_code,slug,name,publication_state)
        values('nl',$1,'Scoped volume fixture','general') returning id`,[randomUUID()])).rows[0].id;
      const list = (await client.query(`insert into word_lists(language_code,slug,name)
        values('nl',$1,'Volume fixture') returning id`,[randomUUID()])).rows[0].id;
      await client.query(`with entries as (
          insert into word_entries(language_code,dictionary_id,headword,part_of_speech,raw)
          select 'nl',$1,'woord '||i,'zn',jsonb_build_object('definition','betekenis '||i)
          from generate_series(1,300) i returning id
        ) insert into word_list_items(list_id,word_id) select $2,id from entries`, [dictionary,list]);
      const read = async () => (await client.query(
        "select read_collection_words_v1($1,'editorial','nl',false) value", [list])).rows[0].value;
      const projection = await read();
      expect(projection).toMatchObject({total:300,known:0,started:0});
      expect(projection.words).toHaveLength(300);
      expect(projection.words).toContainEqual(expect.objectContaining({word:"woord 300",definition:"betekenis 300"}));
      await client.query("update user_settings set material_preferences=$2::jsonb where user_id=$1",
        [learner,{schemaVersion:1,learningLanguages:[{code:"nl",paused:false}],disabledDictionaryIds:[dictionary]}]);
      expect(await read()).toMatchObject({total:0,words:[]});
      await client.query("update dictionaries set publication_state='unpublished' where id=$1",[dictionary]);
      expect(await read()).toBeNull();
      await client.query("delete from word_list_items where list_id=$1",[list]);
      expect(await read()).toMatchObject({total:0,words:[]});
    },learner);
  });

  test("article selection includes and excludes each personal sense before and after splitting", async () => {
    const learner = randomUUID();
    await withTransaction(pool, async client => {
      await signIn(client, learner);
      const [first,second] = (await client.query(
        "select save_personal_article_v2($1,null,'nl','proef','zn',$2,null,'{}') value",
        [randomUUID(), JSON.stringify([
          {definition:"eerste",fields:[{kind:"example",text:"Dit is de eerste proef."}]},
          {definition:"tweede",fields:[{kind:"example",text:"Dit is de tweede proef."}]},
        ])])).rows[0].value.ids;
      const third = (await client.query("select create_user_dictionary_entry($1,null,$2) id",
        [learner,{languageCode:"nl",headword:"proefje",definition:"ander"}])).rows[0].id;
      const list = await makeList(client,learner,[first,second,third]);
      const group = async (id:string) => (await client.query(
        "select private.library_entry_group_id_v1($1) id",[id])).rows[0].id;
      const select = async (groupId:string, all:boolean, projection:object={}) => {
        const librarySelection = {query:"",category:"headwords",languageCode:"nl",articles:{all,groups:[groupId]},...projection};
        return (await client.query("select entry_id from private.training_library_selection_entry_ids_v1($1,$2,'user',$3)",
          [learner,list,{librarySelection}])).rows.map(row => row.entry_id).sort();
      };
      const eligible = async (groupId:string, all:boolean) => {
        const librarySelection = {query:"",category:"headwords",languageCode:"nl",articles:{all,groups:[groupId]},progress:"remaining"};
        return (await client.query(`select entry_id from private.training_recipe_eligible_cards_v1(
          $1,array['word-to-definition'],$2,'user','new','new',null,null,
          private.resolve_training_material_selection_v1($1,$2,'user',$3),false,false)`,
          [learner,list,{librarySelection}])).rows.map(row => row.entry_id).sort();
      };
      const together = await group(first);
      expect(await group(second)).toBe(together);
      expect(await select(together,false)).toEqual([first,second].sort());
      expect(await select(together,true)).toEqual([third]);
      expect(await eligible(together,false)).toEqual([first,second].sort());
      expect(await eligible(together,true)).toEqual([third]);
      expect(await select(together,false,{progress:"remaining",contains:"tweede"})).toEqual([second]);
      expect(await select(together,true,{progress:"remaining",contains:"tweede"})).toEqual([]);
      await client.query(`insert into user_card_status(user_id,entry_id,card_type_id,fsrs_enabled,hidden,fsrs_stability)
        select $1,$2,mode,true,false,graduation_threshold from training_scenarios
        cross join (values ('word-to-definition'),('definition-to-word')) s(mode)
        where id='understanding'`, [learner,first]);
      expect(await select(together,false,{progress:"known"})).toEqual([first]);
      expect(await select(together,false,{progress:"remaining"})).toEqual([second]);
      expect(await select(together,true,{progress:"remaining"})).toEqual([third]);
      await client.query("select move_personal_meaning_v1($1,null)",[second]);
      const separate = await group(second);
      expect(separate).not.toBe(together);
      expect(await select(separate,false)).toEqual([second]);
      expect(await eligible(separate,false)).toEqual([second]);
      expect(await eligible(separate,true)).toEqual([third]);
      expect(await select(separate,true)).toEqual([first,third].sort());
      expect(await select(separate,false,{progress:"remaining"})).toEqual([second]);
      expect(await select(separate,true,{progress:"remaining"})).toEqual([third]);
      expect(await select(together,true,{progress:"known"})).toEqual([]);
    },learner);
  });

  test("catalog totals count only active-language meanings from enabled sources before sorting", async () => {
    const learner = randomUUID();
    await withTransaction(pool, async client => {
      await signIn(client, learner);
      await client.query("insert into languages(code,name) values('en','English') on conflict do nothing");
      const add = async (language:string) => {
        const dictionary = (await client.query(`insert into dictionaries(language_code,slug,name,publication_state)
          values($1,$2,'Example','general') returning id`,[language,randomUUID()])).rows[0].id;
        const id = (await client.query(`insert into word_entries(language_code,dictionary_id,headword,part_of_speech,raw)
          values ($1,$2,$3,'zn','{"definition":"test"}') returning id`,[language,dictionary,randomUUID()])).rows[0].id;
        return {id,dictionary};
      };
      const one = await add("nl"), two = await add("nl"), disabled = await add("nl"), other = await add("en");
      const mixed = await makeList(client,learner,[one.id,disabled.id,other.id]);
      const large = await makeList(client,learner,[one.id,two.id]);
      await client.query("update user_settings set material_preferences=$2::jsonb where user_id=$1",
        [learner,{schemaVersion:1,learningLanguages:[{code:"nl",paused:false},{code:"en",paused:false}],disabledDictionaryIds:[disabled.dictionary]}]);
      const page = async (cursor:unknown) => (await client.query(
        "select read_personal_collection_catalog_v2('','count','all',null,'nl',$1,1,'owned') page",[cursor])).rows[0].page;
      const first = await page(null);
      expect(first.collections).toMatchObject([{id:large,itemCount:2}]);
      expect((await page(first.nextCursor)).collections).toMatchObject([{id:mixed,itemCount:1}]);
      expect((await client.query("select read_collection_words_v1($1,'user','nl',true) value",[mixed])).rows[0].value.total).toBe(1);
    },learner);
  });
});
