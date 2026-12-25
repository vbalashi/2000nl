-- Disposable fresh-install database only.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE
  learner uuid := gen_random_uuid();
  policy jsonb;
  feature text;
  role_name text;
  patch jsonb;
BEGIN
  ASSERT public.get_access_policy() = '{"commercialEnabled":false,"guestsEnabled":false,"dailyLimit":20,"gameDailyLimit":20,"version":1}';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    ASSERT NOT has_function_privilege(role_name,'public.get_access_policy()','execute');
    ASSERT NOT has_function_privilege(role_name,'public.set_access_policy(jsonb,text,text)','execute');
    ASSERT NOT has_table_privilege(role_name,'private.access_policy','select,update');
  END LOOP;
  ASSERT has_function_privilege('service_role','public.get_access_policy()','execute');
  ASSERT has_function_privilege('service_role','public.set_access_policy(jsonb,text,text)','execute');
  INSERT INTO auth.users(id,email) VALUES (learner, learner || '@example.invalid');
  ASSERT public.read_assistant_allowances_v1(learner,false) = '{"commercialEnabled":false}';
  FOREACH feature IN ARRAY ARRAY['ai_reply','dictation'] LOOP
    ASSERT public.reserve_assistant_allowance_v1(learner,feature,gen_random_uuid(),false)
      = '{"decision":"reserved","commercialEnabled":false}';
  END LOOP;
  ASSERT NOT EXISTS (SELECT FROM private.assistant_allowance_accounts WHERE user_id=learner);
  ASSERT NOT EXISTS (SELECT FROM private.assistant_allowance_operations WHERE user_id=learner);
  ASSERT private.effective_learning_tier_v1(learner,now())='free';
  policy := public.set_access_policy('{"guestsEnabled":true}', 'open', 'operator');
  ASSERT policy @> '{"commercialEnabled":false,"guestsEnabled":true,"version":2}';
  policy := public.set_access_policy('{"commercialEnabled":true,"dailyLimit":7}', 'enable');
  ASSERT policy @> '{"commercialEnabled":true,"guestsEnabled":true,"dailyLimit":7,"version":3}';
  policy := public.set_access_policy('{"guestsEnabled":false}', 'close');
  ASSERT policy @> '{"commercialEnabled":true,"guestsEnabled":false,"dailyLimit":7,"version":4}';
  ASSERT EXISTS (SELECT FROM private.access_policy_history h WHERE h.version=2 AND actor='operator' AND reason='open');
  ASSERT public.set_access_policy('{"dailyLimit":null}', 'suspend') @> '{"dailyLimit":null}';
  FOREACH patch IN ARRAY ARRAY['{}'::jsonb,'{"gameDailyLimit":0}'::jsonb,'{"dailyLimit":0}','{"guestsEnabled":"true"}',
      '{"guestsEnabled":null}','{"commercialEnabled":1}','{"version":7}'] LOOP
    BEGIN
      PERFORM public.set_access_policy(patch, 'invalid');
      RAISE EXCEPTION 'Unexpected acceptance of %', patch;
    EXCEPTION WHEN invalid_parameter_value OR check_violation THEN NULL;
    END;
  END LOOP;
  ASSERT public.get_access_policy() @> '{"version":5}';
END;
$$;
-- Real page six through all four compatibility paths, with policy enabled.
DO $$
DECLARE
  learner uuid := gen_random_uuid();
  dictionary uuid;
  collection uuid;
  page jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES (learner, learner || '@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  INSERT INTO public.dictionaries(language_code,slug,name,publication_state)
    VALUES ('nl','page-six-test','Page six','general') RETURNING id INTO dictionary;
  INSERT INTO public.word_lists(language_code,slug,name)
    VALUES ('nl','page-six-test','Page six') RETURNING id INTO collection;
  WITH entries AS (
    INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw)
      SELECT dictionary,'nl','pagination-'||i,'{"definition":"fixture"}'::jsonb FROM generate_series(1,101) i
      RETURNING id
  )
  INSERT INTO public.word_list_items(list_id,word_id) SELECT collection,id FROM entries;
  PERFORM public.refresh_dictionary_search_document(word_id,1) FROM public.word_list_items WHERE list_id=collection;
  FOREACH page IN ARRAY ARRAY[
    public.fetch_library_collection_entries(collection,'curated','{}',p_page=>6),
    public.fetch_words_for_list_gated(collection,p_page=>6),
    public.search_dictionary_entries_v2(p_query=>'pagination',p_dictionary_ids=>ARRAY[dictionary],p_page=>6),
    public.search_word_entries_gated(p_query=>'pagination',p_dictionary_ids=>ARRAY[dictionary],p_page=>6)
  ] LOOP
    ASSERT page @> '{"is_locked":false,"max_allowed":null}' AND jsonb_array_length(page->'items')=1, page::text;
  END LOOP;
END;
$$;
ROLLBACK;
