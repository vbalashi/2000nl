import {afterAll,beforeAll,describe,expect,test} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Pool,type PoolClient} from 'pg';
import {getDbUrl,runMigrations,seedAuthSession,withTransaction} from './dbTestUtils';
const url=getDbUrl();
async function account(db: PoolClient, welcome = false) {
  const id = randomUUID();
  await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@test.local`]);
  // Existing starter tests exercise the operator's automatic-enrollment path.
  if (!welcome) await db.query("delete from private.pending_learning_language_choices where user_id=$1", [id]);
  return id;
}
async function identify(db: PoolClient, id: string) {
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
  await seedAuthSession(db, id);
}
async function configured(db: PoolClient, language = "nl") {
  await db.query("insert into languages(code,name) values($1,$1) on conflict do nothing", [language]);
  const { rows: [dictionary] } = await db.query(`insert into dictionaries(language_code,slug,name,kind,visibility,publication_state,minimum_subscription_tier)
    values($1,$2,'Fixture','curated','system','general','free') returning id`, [language, `starter-${randomUUID()}`]);
  await db.query(`insert into word_entries(dictionary_id,language_code,headword,meaning_id,raw)
    select $1,$2,'starter'||n,1,'{"definition":"test"}'::jsonb from generate_series(1,100) n`, [dictionary.id, language]);
  const { rows: [list] } = await db.query("insert into word_lists(language_code,slug,name) values($1,$2,'Dilum 100') returning id",
    [language, `starter-${randomUUID()}`]);
  await db.query("insert into word_list_items(list_id,word_id) select $1,id from word_entries where dictionary_id=$2", [list.id, dictionary.id]);
  if (language === "nl") {
    await db.query("update private.starter_training_config set dictionary_id=$1,collection_id=$2 where singleton", [dictionary.id,list.id]);
  } else {
    await db.query("insert into private.starter_training_languages(language_code,dictionary_id,collection_id) values($1,$2,$3)",
      [language, dictionary.id, list.id]);
  }
  return { dictionary: dictionary.id, list: list.id };
}
async function retry(db: PoolClient) {
  return (await db.query("select public.retry_starter_training_v1() as status")).rows[0].status;
}
async function registerWithOptions(db: PoolClient, germanActive = false) {
  const options = [{ code: "nl", paused: false }, { code: "de", paused: !germanActive }, { code: "es", paused: true }];
  await db.query("update private.new_learner_defaults set material_preferences=jsonb_set(material_preferences,'{learningLanguages}',$1::jsonb)",
    [JSON.stringify(options)]);
  const id = await account(db, true);
  await identify(db, id);
  return id;
}
async function selectGermanAndAddDutch(db: PoolClient) {
  await db.query("select public.choose_initial_learning_languages_v1(array['de'])");
  await db.query("select public.save_account_material_preferences_v1(1,$1)", [{schemaVersion:1,learningLanguages:[{code:'de',paused:false},{code:'nl',paused:false}],disabledDictionaryIds:[]}]);
}
const settings=async(c:PoolClient,id:string)=>(await c.query('select training_setups,training_setups_revision from user_settings where user_id=$1',[id])).rows[0];
const state=async(c:PoolClient,id:string)=>(await c.query('select status,last_failure from private.starter_training_initializations where user_id=$1',[id])).rows[0];
describe.skipIf(!url)('new learner starter training',()=>{
 const pool=new Pool({connectionString:url});beforeAll(()=>runMigrations(pool),120000);afterAll(()=>pool.end());
 test('allows eligible material beyond starters in availability, collection start and issuance', async () => {
  const client=await pool.connect();
  try {
   await client.query(readFileSync(new URL('../../../../db/test-fixtures/free_training_material.sql',import.meta.url),'utf8'));
  } finally {
   await client.query('ROLLBACK');
   client.release();
  }
 });

 test('waits for welcome, offers published packs and uses the selected primary', () => withTransaction(pool, async db => {
   const dutch = await configured(db);
   const german = await configured(db, "de");
   const id = await registerWithOptions(db);
   expect(await retry(db)).toBe("pending");
   expect((await settings(db, id)).training_setups.trainings).toHaveLength(0);
   const { rows: [{ value }] } = await db.query("select public.read_learner_configuration_v1() as value");
   expect(value.learningLanguageChoices.map((choice: { code: string }) => choice.code)).toEqual(["nl", "de"]);
   await db.query("savepoint unavailable_offer");
   await expect(db.query("select public.choose_initial_learning_languages_v1(array['es'])")).rejects.toMatchObject({code:"22023"});
   await db.query("rollback to savepoint unavailable_offer");
   await selectGermanAndAddDutch(db);
   expect((await db.query("select language_code from user_settings where user_id=$1", [id])).rows[0].language_code).toBe("de");
   await retry(db);
   const { training_setups: accepted } = await settings(db, id);
   expect(accepted.trainings.find((item: { id: string }) => item.id === accepted.mainTrainingId))
     .toMatchObject({languageCode:"de",name:"Dilum 100",draft:{listValue:`curated:${german.list}`}});
   expect(accepted.trainings).toHaveLength(2);
   for (const setup of accepted.trainings) {
     expect(setup.draft.listValue).toBe(`curated:${setup.languageCode === "de" ? german.list : dutch.list}`);
   }
   expect((await db.query("select public.choose_initial_learning_languages_v1(array['nl']) as value")).rows[0].value).toBe("superseded");
   await retry(db);
   expect((await settings(db, id)).training_setups).toEqual(accepted);
 }));
 test.each([{codes:["it"]}])("catalog-first welcome saves $codes without a recipe for a language with no starter", ({codes}) =>
   withTransaction(pool, async db => {
     await configured(db);
     await configured(db, "de");
     const id = await registerWithOptions(db);
     await db.query("savepoint invalid_added");
     await expect(db.query("select public.choose_initial_learning_languages_v2($1,array['pt'])", [codes]))
       .rejects.toMatchObject({code:"22023"});
     await db.query("rollback to savepoint invalid_added");
     const choose = () => db.query("select public.choose_initial_learning_languages_v2($1,array['it']) as value", [codes]);
     expect((await choose()).rows[0].value).toBe("saved");
     expect((await choose()).rows[0].value).toBe("superseded");
     const {rows:[saved]} = await db.query("select language_code,material_preferences,material_preferences_revision from user_settings where user_id=$1", [id]);
     expect(saved.language_code).toBe("it");
     expect(saved.material_preferences_revision).toBe(1);
     expect(saved.material_preferences.learningLanguages.filter((item: {paused:boolean}) => !item.paused)
       .map((item: {code:string}) => item.code).sort()).toEqual([...codes].sort());
     await retry(db);
     const {training_setups} = await settings(db, id);
     expect(training_setups.trainings.map((item: {languageCode:string}) => item.languageCode).sort())
       .toEqual(codes.filter(code => code!=="it").sort());
   }));

 test('withholds an unusable registered pack and recovers a stale welcome from the current offered packs', () => withTransaction(pool, async db => {
   const german = await configured(db, "de");
   // The default signup offer contains only Dutch and English.
   const id = await account(db, true);
   await identify(db, id);
   const options = async () => (await db.query("select public.read_learner_configuration_v1() as value")).rows[0].value.learningLanguageChoices;
   await db.query("update dictionaries set minimum_subscription_tier='premium' where id=$1", [german.dictionary]);
   expect(await options()).toEqual([]);
   await db.query("savepoint withdrawn");
   await expect(db.query("select public.choose_initial_learning_languages_v1(array['en'])")).rejects.toMatchObject({code:"22023"});
   await db.query("rollback to savepoint withdrawn");
   await db.query("update dictionaries set minimum_subscription_tier='free' where id=$1", [german.dictionary]);
   await db.query(`update private.new_learner_defaults set primary_language='de',
     material_preferences=jsonb_set(material_preferences,'{learningLanguages}','[{"code":"de","paused":false}]')`);
   expect(await options()).toEqual([{code:"de",paused:false}]);
   await db.query("select public.choose_initial_learning_languages_v1(array['de'])");
   const learner = (await db.query("select language_code,material_preferences from user_settings where user_id=$1", [id])).rows[0];
   expect(learner.language_code).toBe("de");
   expect(learner.material_preferences.learningLanguages).toEqual([
     {code:"de",paused:false},
   ]);
   expect(await retry(db)).toBe("complete");
   expect((await settings(db, id)).training_setups.trainings[0]).toMatchObject({languageCode:"de",draft:{listValue:`curated:${german.list}`}});
 }));
 test('a withdrawn secondary pack only blocks its own language and retries after restoration', () => withTransaction(pool, async db => {
   const dutch = await configured(db);
   const german = await configured(db, "de");
   const id = await registerWithOptions(db);
   await selectGermanAndAddDutch(db);
   await db.query("delete from word_list_items where list_id=$1", [dutch.list]);
   expect(await retry(db)).toBe("pending");
   const snapshot = (await db.query("select public.read_account_starter_snapshot_v1() as value")).rows[0].value;
   expect(snapshot).toMatchObject({starterStatus:"pending",pendingStarterLanguages:["nl"]});
   expect(snapshot.document.trainings).toHaveLength(1);
   expect(snapshot.document.trainings[0]).toMatchObject({id:snapshot.document.mainTrainingId,languageCode:"de",draft:{listValue:`curated:${german.list}`}});
   await db.query("insert into word_list_items(list_id,word_id) select $1,id from word_entries where dictionary_id=$2", [dutch.list,dutch.dictionary]);
   expect(await retry(db)).toBe("complete");
   expect((await settings(db, id)).training_setups.trainings).toHaveLength(2);
 }));
 test('reserves the main training for the chosen primary while its pack recovers', () => withTransaction(pool, async db => {
   const dutch = await configured(db);
   const german = await configured(db, "de");
   const id = await registerWithOptions(db);
   await selectGermanAndAddDutch(db);
   await db.query("delete from word_list_items where list_id=$1", [german.list]);
   expect(await retry(db)).toBe("pending");
   const partial = (await db.query("select public.read_account_starter_snapshot_v1() as value")).rows[0].value;
   expect(partial.pendingStarterLanguages).toEqual(["de"]);
   expect(partial.document.mainTrainingId).toBeNull();
   expect(partial.document.trainings).toHaveLength(1);
   const secondary = partial.document.trainings[0];
   expect(secondary).toMatchObject({languageCode:"nl",draft:{listValue:`curated:${dutch.list}`}});
   await db.query("insert into word_list_items(list_id,word_id) select $1,id from word_entries where dictionary_id=$2", [german.list,german.dictionary]);
   expect(await retry(db)).toBe("complete");
   const final = (await settings(db, id)).training_setups;
   expect(final.trainings).toHaveLength(2);
   expect(final.trainings).toContainEqual(secondary);
   expect(final.trainings.find((item: { id: string }) => item.id === final.mainTrainingId))
     .toMatchObject({languageCode:"de",draft:{listValue:`curated:${german.list}`}});
 }));
 test('capacity-limited starter preserves every saved setup and resumes after the learner frees space', () => withTransaction(pool, async db => {
   await configured(db);
   await configured(db, "de");
   const id = await registerWithOptions(db);
   await db.query("select public.choose_initial_learning_languages_v1(array['nl'])");
   expect(await retry(db)).toBe("complete");
   const first = await settings(db, id);
   const original = first.training_setups.trainings[0];
   const trainings = [original, ...Array.from({length:99}, (_,index) => ({...original,id:`personal-${index}`,name:`Personal ${index}`}))];
   const full = {...first.training_setups,trainings};
   await db.query("select public.save_account_training_setups_v1($1,$2)", [first.training_setups_revision, full]);
   await db.query("select public.update_learning_preferences($1,p_language_code=>'de')", [id]);
   expect(await retry(db)).toBe("pending");
   const snapshot = (await db.query("select public.read_account_starter_snapshot_v1() as value")).rows[0].value;
   expect(snapshot).toMatchObject({starterStatus:"pending",pendingStarterLanguages:[],document:full});
   await db.query("select public.save_account_training_setups_v1($1,$2)", [snapshot.revision, {...full,trainings:trainings.slice(0,99)}]);
   expect(await retry(db)).toBe("complete");
   const recovered = (await settings(db, id)).training_setups;
   expect(recovered.trainings).toHaveLength(100);
   expect(recovered.trainings.slice(0,99)).toEqual(trainings.slice(0,99));
   expect(recovered.trainings[99]).toMatchObject({languageCode:"de"});
   expect(recovered.mainTrainingId).toBe(original.id);
 }));
 test('creates an additional language exactly once and preserves the main setup across removal and reselection', () => withTransaction(pool, async db => {
   await configured(db);
   const german = await configured(db, "de");
   const id = await registerWithOptions(db);
   await db.query("select public.choose_initial_learning_languages_v1(array['nl'])");
   await retry(db);
   const { training_setups: first } = await settings(db, id);
   expect(first.trainings).toHaveLength(1);
   await db.query("select public.update_learning_preferences($1,p_language_code=>'de')", [id]);
   await retry(db);
   const { training_setups: combined, training_setups_revision: revision } = await settings(db, id);
   expect(combined.mainTrainingId).toBe(first.mainTrainingId);
   expect(combined.trainings).toHaveLength(2);
   expect(combined.trainings).toContainEqual(first.trainings[0]);
   expect(combined.trainings).toContainEqual(expect.objectContaining({languageCode:"de",draft:expect.objectContaining({listValue:`curated:${german.list}`})}));
   await db.query("select public.select_starter_training_language_v1('de')");
   await retry(db);
   expect((await settings(db, id)).training_setups_revision).toBe(revision);
   await db.query("select public.save_account_training_setups_v1($1,$2)", [revision, first]);
   await db.query("select public.select_starter_training_language_v1('de')");
   await retry(db);
   expect((await settings(db, id)).training_setups).toEqual(first);
 }));
 test('an old account with no registration marker opts in through explicit language selection', () => withTransaction(pool, async db => {
   const german = await configured(db, "de");
   const id = await registerWithOptions(db, true);
   // Model a pre-migration account that had already enabled German.
   await db.query(`update user_settings set material_preferences=jsonb_set(material_preferences,'{learningLanguages}',
     '[{"code":"nl","paused":false},{"code":"de","paused":false}]'::jsonb) where user_id=$1`, [id]);
   await db.query("delete from private.pending_learning_language_choices where user_id=$1", [id]);
   await db.query("delete from private.starter_training_initializations where user_id=$1", [id]);
   await db.query("delete from private.starter_training_language_initializations where user_id=$1", [id]);
   const original = await settings(db, id);
   await retry(db);
   expect(await settings(db, id)).toEqual(original);
   await db.query("select public.select_starter_training_language_v1('de')");
   await retry(db);
   const { training_setups } = await settings(db, id);
   expect(training_setups.trainings).toHaveLength(1);
   expect(training_setups.trainings[0]).toMatchObject({languageCode:"de",draft:{listValue:`curated:${german.list}`}});
 }));
 test('an implicit catalog account enrolls only the language explicitly selected in training', () => withTransaction(pool, async db => {
   await configured(db);
   const german = await configured(db, "de");
   const id = await account(db);
   await identify(db, id);
   await db.query("delete from private.starter_training_initializations where user_id=$1", [id]);
   await db.query("update user_settings set material_preferences=jsonb_set(material_preferences,'{learningLanguages}','[]') where user_id=$1", [id]);
   const original = await settings(db, id);
   expect(await retry(db)).toBe("not_applicable");
   expect(await settings(db, id)).toEqual(original);

   expect((await db.query("select public.select_starter_training_language_v1('de') as status")).rows[0].status).toBe("pending");
   expect(await retry(db)).toBe("complete");
   const first = await settings(db, id);
   expect(first.training_setups.trainings).toHaveLength(1);
   expect(first.training_setups.trainings[0]).toMatchObject({
     id:first.training_setups.mainTrainingId,languageCode:"de",draft:{listValue:`curated:${german.list}`},
   });
   expect(await retry(db)).toBe("complete");
   expect(await settings(db, id)).toEqual(first);
 }));
 test('materializing the implicit catalog during a first Settings pause preserves the other languages without enrolling them', () => withTransaction(pool, async db => {
   await configured(db);
   await configured(db,"de");
   await configured(db,"fr");
   const id = await account(db);
   await identify(db,id);
   await db.query("delete from private.starter_training_initializations where user_id=$1", [id]);
   await db.query("update user_settings set material_preferences=jsonb_set(material_preferences,'{learningLanguages}','[]') where user_id=$1",[id]);
   const original = await settings(db,id);
   const prefs = {schemaVersion:1,learningLanguages:[{code:"de",paused:false},{code:"nl",paused:false},{code:"fr",paused:true}],disabledDictionaryIds:[]};
   await db.query("select public.save_account_material_preferences_v1(0,$1)",[prefs]);
   expect(await retry(db)).toBe("not_applicable");
   expect(await settings(db,id)).toEqual(original);
   expect((await db.query("select language_code from private.starter_training_language_initializations where user_id=$1",[id])).rows).toEqual([]);

   prefs.learningLanguages[2].paused=false;
   await db.query("select public.save_account_material_preferences_v1(1,$1)",[prefs]);
   expect(await retry(db)).toBe("complete");
   expect((await settings(db,id)).training_setups.trainings.map((item:{languageCode:string})=>item.languageCode)).toEqual(["fr"]);
 }));
 test('switching to an already-created secondary settles the original signup marker and preserves both recipes across retries', () => withTransaction(pool, async db => {
   await configured(db);
   const german = await configured(db,"de");
   const id = await registerWithOptions(db);
   await selectGermanAndAddDutch(db);
   await db.query("delete from word_list_items where list_id=$1",[german.list]);
   expect(await retry(db)).toBe("pending");
   const first = await settings(db,id);
   const secondary = first.training_setups.trainings[0];
   expect(secondary.languageCode).toBe("nl");
   expect(first.training_setups.mainTrainingId).toBeNull();

   await db.query("select public.update_learning_preferences($1,p_language_code=>'nl')",[id]);
   expect(await retry(db)).toBe("pending");
   expect(await state(db,id)).toEqual({status:"complete",last_failure:null});
   const snapshot = async () => (await db.query("select public.read_account_starter_snapshot_v1() as value")).rows[0].value;
   expect(await snapshot()).toMatchObject({starterStatus:"pending",pendingStarterLanguages:["de"],document:{mainTrainingId:secondary.id,trainings:[secondary]}});
   await db.query("insert into word_list_items(list_id,word_id) select $1,id from word_entries where dictionary_id=$2",[german.list,german.dictionary]);
   expect(await retry(db)).toBe("complete");
   const complete = await snapshot();
   expect(complete).toMatchObject({starterStatus:"complete",pendingStarterLanguages:null,document:{mainTrainingId:secondary.id}});
   expect(complete.document.trainings).toHaveLength(2);
   expect(complete.document.trainings).toContainEqual(secondary);
   expect(await retry(db)).toBe("complete");
   expect(await snapshot()).toEqual(complete);
 }));
 test('persists one main recipe, survives reload and deletion',()=>withTransaction(pool,async c=>{
  const {list}=await configured(c),id=await account(c);
  expect(await state(c,id)).toEqual({status:'pending',last_failure:null});
  await c.query('select private.initialize_starter_training_v1($1)',[id]);
  const first=await settings(c,id),item=first.training_setups.trainings[0];
  expect(first.training_setups.mainTrainingId).toBe(item.id);expect(first.training_setups_revision).toBe(1);
  expect(item).toMatchObject({name:'Dilum 100',languageCode:'nl',draft:{listValue:`curated:${list}`,materialMode:'collection',modes:['word-to-definition','definition-to-word'],sessionSize:10}});
  expect(await state(c,id)).toEqual({status:'complete',last_failure:null});
  await c.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);
  const filter={};
  const candidates=(await c.query("select card_type_id from private.training_scheduler_candidates_v2($1,ARRAY['word-to-definition','definition-to-word'],$3,'curated','both','auto',ARRAY[]::uuid[],ARRAY[]::text[],$2,false,false) where queue_source='new'",[id,filter,list])).rows;
  expect(candidates.length).toBeGreaterThan(0);expect(candidates.every((row:{card_type_id:string})=>row.card_type_id==='word-to-definition')).toBe(true);
  await c.query('select private.initialize_starter_training_v1($1)',[id]);expect(await settings(c,id)).toEqual(first);
  await c.query(`update user_settings set training_setups='{"schemaVersion":1,"trainings":[],"mainTrainingId":null}',training_setups_revision=2 where user_id=$1`,[id]);
  await c.query('select private.initialize_starter_training_v1($1)',[id]);expect((await settings(c,id)).training_setups.trainings).toEqual([]);
 }));
 test('registration survives missing configuration; retry repairs only untouched accounts',()=>withTransaction(pool,async c=>{
  await c.query('update private.starter_training_config set dictionary_id=null');const id=await account(c);await c.query('select private.initialize_starter_training_v1($1)',[id]);expect(await state(c,id)).toEqual({status:'pending',last_failure:'primary_dictionary_unavailable'});
  const other=await account(c);await c.query('update user_settings set training_setups_revision=1 where user_id=$1',[other]);await configured(c);
  expect((await c.query('select private.initialize_starter_training_v1($1) result',[id])).rows[0].result).toBe('complete');expect((await settings(c,id)).training_setups.trainings).toHaveLength(1);
  expect((await c.query('select private.initialize_starter_training_v1($1) result',[other])).rows[0].result).toBe('superseded');
 }));
 test('existing accounts without a marker are never changed',()=>withTransaction(pool,async c=>{
  await configured(c);const id=await account(c);await c.query('delete from private.starter_training_initializations where user_id=$1',[id]);const before=await settings(c,id);
  expect((await c.query('select private.initialize_starter_training_v1($1) result',[id])).rows[0].result).toBe('not_applicable');expect(await settings(c,id)).toEqual(before);
 }));
 test('missing collection remains pending until configured; retry is scoped to its caller',()=>withTransaction(pool,async c=>{
  const {list}=await configured(c);await c.query('update private.starter_training_config set collection_id=null');
  const id=await account(c);await c.query('select private.initialize_starter_training_v1($1)',[id]);expect(await state(c,id)).toEqual({status:'pending',last_failure:'starter_collection_unavailable'});
  await c.query('update private.starter_training_config set collection_id=$1',[list]);
  await c.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);await c.query('set local role authenticated');
  expect((await c.query('select public.retry_starter_training_v1() result')).rows[0].result).toBe('complete');
  await c.query('reset role');expect((await settings(c,id)).training_setups.trainings).toHaveLength(1);
 }));

 test('starter includes all meanings in the collection and excludes other entries',()=>withTransaction(pool,async c=>{
  const {dictionary,list}=await configured(c);const id=await account(c);
  await c.query(`insert into word_entries(dictionary_id,language_code,headword,meaning_id,raw) values($1,'nl','starter1',2,'{"definition":"another meaning"}'::jsonb),($1,'nl','outside',1,'{"definition":"outside"}'::jsonb)`,[dictionary]);
  await c.query("insert into word_list_items(list_id,word_id) select $1,id from word_entries where dictionary_id=$2 and headword='starter1' and meaning_id=2",[list,dictionary]);
  await c.query('select private.initialize_starter_training_v1($1)',[id]);
  const rows=(await c.query("select e.headword,e.meaning_id from private.training_recipe_eligible_cards_v1($1,ARRAY['word-to-definition'],$2,'curated','both','auto',ARRAY[]::uuid[],ARRAY[]::text[],'{}'::jsonb,false,false) c join word_entries e on e.id=c.entry_id where c.intrinsic_source='new'",[id,list])).rows;
  expect(rows.filter((row:{headword:string})=>row.headword==='starter1')).toHaveLength(2);
  expect(rows.some((row:{headword:string})=>row.headword==='outside')).toBe(false);
 }));
 test('rejects collection entries outside the configured dictionary',()=>withTransaction(pool,async c=>{
  const {list}=await configured(c);const id=await account(c);
  const foreign=(await c.query(`insert into dictionaries(language_code,slug,name,kind,visibility,publication_state,minimum_subscription_tier) values('nl',$1,'Other','curated','system','general','free') returning id`,[`foreign-${randomUUID()}`])).rows[0].id;
  await c.query(`with e as (insert into word_entries(dictionary_id,language_code,headword,meaning_id,raw) values($1,'nl','other',1,'{"definition":"other"}'::jsonb) returning id) insert into word_list_items(list_id,word_id) select $2,id from e`,[foreign,list]);
  expect((await c.query('select private.initialize_starter_training_v1($1) result',[id])).rows[0].result).toBe('pending');
  expect((await state(c,id)).last_failure).toBe('starter_collection_unavailable');
 }));
 test('unrenderable material remains pending even when all ranks match',()=>withTransaction(pool,async c=>{
  const {dictionary}=await configured(c),id=await account(c);
  await c.query('insert into private.unrenderable_ordinary_direct_entries_v1(entry_id) select id from word_entries where dictionary_id=$1 on conflict do nothing',[dictionary]);
  expect((await c.query('select private.initialize_starter_training_v1($1) result',[id])).rows[0].result).toBe('pending');
  expect(await state(c,id)).toEqual({status:'pending',last_failure:'starter_cards_unavailable'});
 }));
 test('registration does not wait for a locked dictionary configuration',async()=>{
  const blocker=await pool.connect(),registrar=await pool.connect();
  try {
   await blocker.query('begin');await blocker.query('lock table private.starter_training_config in access exclusive mode');
   await registrar.query('begin');await registrar.query("set local statement_timeout='800ms'");
   const id=await account(registrar);expect(await state(registrar,id)).toEqual({status:'pending',last_failure:null});
  } finally {await registrar.query('rollback');await blocker.query('rollback');registrar.release();blocker.release();}
 });

 test('unexpected initializer errors leave an explicit retryable failure',()=>withTransaction(pool,async c=>{
  const id=await account(c);await c.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);
  await c.query(`create or replace function private.initialize_starter_training_v1(p_user_id uuid) returns text language plpgsql as $$ begin raise exception 'fixture failure'; end $$`);
  expect((await c.query('select public.retry_starter_training_v1() result')).rows[0].result).toBe('pending');
  expect(await state(c,id)).toEqual({status:'pending',last_failure:'unexpected_error'});
 }));

 test('atomic read distinguishes pending, completed and existing accounts',()=>withTransaction(pool,async c=>{
  await configured(c);const id=await account(c);
  await c.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);
  const snapshot=async()=>(await c.query('select public.read_account_starter_snapshot_v1() value')).rows[0].value;
  expect(await snapshot()).toMatchObject({revision:0,starterStatus:'pending',document:{trainings:[]}});
  await c.query('select public.retry_starter_training_v1()');
  const complete=await snapshot();expect(complete.starterStatus).toBe('complete');expect(complete.document.trainings).toHaveLength(1);
  await c.query('delete from private.starter_training_initializations where user_id=$1',[id]);
  expect((await snapshot()).starterStatus).toBe('complete');
  await c.query('delete from private.starter_training_language_initializations where user_id=$1',[id]);
  expect((await snapshot()).starterStatus).toBe('not_applicable');
 }));

 test('concurrent retries materialize a single starter and expose a consistent snapshot', async () => {
   const writer = await pool.connect();
   const reader = await pool.connect();
   let id: string | undefined;
   let fixture: Awaited<ReturnType<typeof configured>> | undefined;
   try {
     await writer.query("begin");
     id = await account(writer);
     await identify(writer, id);
     await writer.query("commit");
     await writer.query("begin");
     await identify(writer, id);
     const {rows:[previous]} = await writer.query("select dictionary_id, collection_id from private.starter_training_config where singleton for update");
     fixture = await configured(writer);
     expect(await retry(writer)).toBe("complete");
     const created = await settings(writer, id);
     // Keep the installation's shared registry untouched at this transaction's commit.
     await writer.query("update private.starter_training_config set dictionary_id=$1,collection_id=$2 where singleton",
       [previous.dictionary_id, previous.collection_id]);
     await reader.query("begin");
     await reader.query("set local statement_timeout='5s'");
     await reader.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.session_id',$1,true)", [id]);
     const snapshot = async () => (await reader.query("select public.read_account_starter_snapshot_v1() as value")).rows[0].value;
     expect(await snapshot()).toMatchObject({starterStatus:"pending",document:{trainings:[]}});
     const competingRetry = retry(reader);
     await writer.query("commit");
     expect(await competingRetry).toBe("complete");
     expect(await snapshot()).toMatchObject({starterStatus:"complete",revision:1,document:created.training_setups});
   } finally {
     await reader.query("rollback");
     await writer.query("rollback");
     try {
       if (id) await writer.query("delete from auth.users where id=$1", [id]);
       if (fixture) {
         await writer.query("delete from word_lists where id=$1", [fixture.list]);
         await writer.query("delete from word_entries where dictionary_id=$1", [fixture.dictionary]);
         await writer.query("delete from dictionaries where id=$1", [fixture.dictionary]);
       }
     } finally {
       reader.release();
       writer.release();
     }
   }
 });
 test('direct reader and retry respect admission denial',()=>withTransaction(pool,async c=>{
  const id=await account(c);await c.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);
  await c.query("update private.admission_control set enabled=true,mode='approval-required'");
  await c.query('set local role authenticated');
  for(const fn of ['read_account_starter_snapshot_v1','retry_starter_training_v1']) {
   await c.query('savepoint denied');await expect(c.query(`select public.${fn}()`)).rejects.toThrow('unauthorized');await c.query('rollback to savepoint denied');
  }
  await c.query('reset role');expect(await state(c,id)).toEqual({status:'pending',last_failure:null});
 }));

});
