\set ON_ERROR_STOP on
-- Run only against an isolated fixture containing linked learners with
-- readable, enabled dictionaries and due cards on both sides of the link.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '300s';
CREATE TEMP TABLE saved_links AS SELECT * FROM private.training_links;
CREATE TEMP TABLE saved_states AS
  SELECT s.* FROM public.user_card_status s JOIN saved_links l
    ON s.user_id=l.user_id AND s.entry_id=l.source_entry_id;

DO $$
DECLARE
  learner record;
  modes text[] := ARRAY['word-to-definition','definition-to-word'];
  scope jsonb;
  sid uuid;
  src uuid;
  test_list uuid;
  prefs jsonb;
  expected integer;
  total integer;
  after_total integer;
  availability jsonb;
  progress jsonb;
BEGIN
  ASSERT EXISTS (SELECT FROM saved_links);
  ASSERT NOT has_function_privilege('authenticated','private.training_link_excluded(uuid,uuid)','EXECUTE');
  ASSERT NOT has_table_privilege('authenticated','private.training_links','SELECT');
  FOR learner IN
    SELECT DISTINCT l.user_id, e.dictionary_id, e.language_code
    FROM saved_links l JOIN public.word_entries e ON e.id=l.source_entry_id
    ORDER BY 1,2
  LOOP
    PERFORM set_config('request.jwt.claim.sub',learner.user_id::text,true);
    scope := jsonb_build_object('dictionaryScope',jsonb_build_object(
      'mode','selected','languageCode',learner.language_code,
      'dictionaryIds',jsonb_build_array(learner.dictionary_id)));

    DELETE FROM private.training_links WHERE user_id=learner.user_id;
    CREATE TEMP TABLE original AS
      SELECT entry_id,card_type_id,queue_source
      FROM private.training_scheduler_candidates_v2(learner.user_id,modes,NULL,'curated','review','review',
         NULL,NULL,scope,false,false) WHERE queue_source IN ('learning','review');
    SELECT count(*) INTO total FROM original;
    SELECT count(*) INTO expected FROM original o WHERE NOT EXISTS (
      SELECT FROM saved_links l WHERE l.user_id=learner.user_id AND l.source_entry_id=o.entry_id);
    ASSERT total>expected AND expected>0, 'need both linked and unlinked reviews';
    SELECT o.entry_id INTO src FROM original o JOIN saved_links l
      ON l.source_entry_id=o.entry_id AND l.user_id=learner.user_id LIMIT 1;
    ASSERT NOT private.training_link_excluded(learner.user_id,src);
    ASSERT NOT private.training_link_excluded(gen_random_uuid(),src);

    sid := (public.start_training_session(learner.user_id,modes,NULL,'curated','review',scope,
      total::text,gen_random_uuid(),1)->>'sessionId')::uuid;
    ASSERT EXISTS (SELECT FROM public.training_session_members m WHERE m.session_id=sid AND m.entry_id=src);
    INSERT INTO public.user_word_lists(user_id,name,language_code,primary_language_code)
    VALUES (learner.user_id,gen_random_uuid()::text,learner.language_code,learner.language_code)
    RETURNING id INTO test_list;
    INSERT INTO public.user_word_list_items(list_id,word_id) VALUES (test_list,src);
    ASSERT (public.get_scenario_stats(learner.user_id,'understanding',test_list,'user')->>'total')::int=1;
    ASSERT (public.get_training_stats(learner.user_id,modes,test_list,'user')->>'totalItems')::int=1;
    progress := public.get_training_material_progress_v1(learner.language_code);
    INSERT INTO private.training_links SELECT * FROM saved_links WHERE user_id=learner.user_id;
    ASSERT private.training_link_excluded(learner.user_id,src);
    ASSERT NOT private.training_link_excluded(gen_random_uuid(),src);
    ASSERT private.training_pair_excluded_v1(learner.user_id,'meaning',src,NULL,NULL,modes[1]);
    ASSERT private.training_pair_excluded_v1(learner.user_id,'meaning',src,NULL,NULL,modes[2]);
    BEGIN
      PERFORM public.record_card_view(learner.user_id,src,modes[1]);
      RAISE EXCEPTION 'view of a transferred source must be rejected';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'word entry not found' THEN RAISE; END IF;
    END;
    CREATE TEMP TABLE actual AS
      SELECT entry_id,card_type_id,queue_source
      FROM private.training_scheduler_candidates_v2(learner.user_id,modes,NULL,'curated','review','review',
         NULL,NULL,scope,false,false) WHERE queue_source IN ('learning','review');
    SELECT count(*) INTO after_total FROM actual;
    ASSERT after_total=expected;
    ASSERT (public.get_training_session_plan(learner.user_id,modes,NULL,'curated','review',scope,
      'all-due-today',1)->>'plannedReview')::int=expected;
    ASSERT NOT EXISTS (SELECT * FROM actual EXCEPT ALL SELECT * FROM original);
    ASSERT NOT EXISTS (SELECT FROM actual a JOIN saved_links l
      ON l.user_id=learner.user_id AND l.source_entry_id=a.entry_id);
    ASSERT (public.get_training_session_snapshot(learner.user_id,sid)->>'plannedTotal')::int=expected;
    ASSERT NOT EXISTS (SELECT FROM public.training_session_members m JOIN saved_links l
      ON l.user_id=learner.user_id AND l.source_entry_id=m.entry_id WHERE m.session_id=sid);
    ASSERT (SELECT (b->>'total')::int-(a->>'total')::int FROM
      jsonb_array_elements(progress->'materials') b,
      jsonb_array_elements(public.get_training_material_progress_v1(learner.language_code)->'materials') a
      WHERE b->>'kind'='all' AND a->>'kind'='all') =
      (SELECT count(*) FROM saved_links l JOIN public.word_entries e ON e.id=l.source_entry_id
       WHERE l.user_id=learner.user_id AND e.language_code=learner.language_code);
    ASSERT (public.get_scenario_stats(learner.user_id,'understanding',test_list,'user')->>'total')::int=0;
    ASSERT (public.get_scenario_word_stats(learner.user_id,src,'understanding')->>'cards_started')::int=0;
    ASSERT (public.get_training_stats(learner.user_id,modes,test_list,'user')->>'totalItems')::int=0;
    ASSERT public.get_detailed_training_stats(learner.user_id,modes,test_list,'user') @>
      '{"totalWordsInList":0,"totalWordsLearned":0,"reviewCardsDue":0}'::jsonb;
    ASSERT NOT EXISTS (SELECT FROM private.training_collection_catalog_cohort_v2(
      learner.user_id,'',learner.language_code,NULL,NULL,10,ARRAY[test_list],'all') WHERE available_item_count>0);
    ASSERT NOT (public.training_source_keys_v1(learner.language_code) ? ('user:' || test_list));
    availability := public.read_training_recipe_availability_v1(learner.user_id,modes,NULL,'curated',scope,'meaning');
    ASSERT (availability->>'totalCards')::int = (SELECT count(*) FROM
      private.training_recipe_eligible_cards_v1(learner.user_id,modes,NULL,'curated','both','auto',
        ARRAY[]::uuid[],ARRAY[]::text[],scope,false,false));
    ASSERT NOT EXISTS (SELECT FROM private.training_recipe_eligible_cards_v1(
      learner.user_id,modes,NULL,'curated','both','auto',ARRAY[]::uuid[],ARRAY[]::text[],scope,false,false) c
      JOIN saved_links l ON l.source_entry_id=c.entry_id AND l.user_id=learner.user_id);

    SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id=learner.user_id;
    UPDATE public.user_settings SET material_preferences=jsonb_set(prefs,'{disabledDictionaryIds}',
      jsonb_build_array(learner.dictionary_id)) WHERE user_id=learner.user_id;
    ASSERT private.training_link_excluded(learner.user_id,src);
    BEGIN
      PERFORM public.get_training_session_plan(learner.user_id,modes,NULL,'curated','review',scope,'10',1);
      RAISE EXCEPTION 'disabled source accepted for a new plan';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'training_material_unavailable' THEN RAISE; END IF;
    END;
    ASSERT NOT EXISTS (SELECT FROM jsonb_array_elements(
      public.get_training_material_progress_v1(learner.language_code)->'materials') m
      WHERE m->>'kind'='dictionary' AND m->>'id'=learner.dictionary_id::text);
    UPDATE public.user_settings SET material_preferences=prefs WHERE user_id=learner.user_id;
    DELETE FROM private.training_links WHERE user_id=learner.user_id;
    ASSERT (public.get_training_session_snapshot(learner.user_id,sid)->>'plannedTotal')::int=total;
    ASSERT EXISTS (SELECT FROM public.training_session_members m WHERE m.session_id=sid AND m.entry_id=src);
    ASSERT public.get_training_material_progress_v1(learner.language_code)=progress;
    INSERT INTO private.training_links SELECT * FROM saved_links WHERE user_id=learner.user_id;
    RAISE NOTICE 'Review queue and session before %, linked %, restored %',total,after_total,total;
    DROP TABLE original,actual;
  END LOOP;
  ASSERT NOT EXISTS (SELECT * FROM saved_states EXCEPT ALL SELECT * FROM public.user_card_status);
END;
$$;
ROLLBACK;
