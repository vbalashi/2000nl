-- Disposable fixture. A linked pair with no prior schedule per learner.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
DO $test$
DECLARE
  f record;
  list_id_test uuid;
  own_list uuid;
  modes text[]:=ARRAY['word-to-definition'];
  response jsonb;
  receipt jsonb;
  event uuid;
  n integer:=0;
  start_at uuid;
  session_id_test uuid;
BEGIN
  FOR f IN SELECT DISTINCT ON (l.user_id) l.user_id uid,l.source_entry_id src,l.target_entry_id dst,w.language_code lang
    FROM private.training_links l JOIN public.word_entries w ON w.id=l.target_entry_id
    LEFT JOIN private.source_entry_bindings b ON b.word_entry_id=w.id AND b.binding_state='active'
    WHERE l.use_in_collections AND coalesce(b.sense_ordinal,1)=1
      AND NOT EXISTS(SELECT FROM public.user_card_status s WHERE s.user_id=l.user_id AND s.entry_id IN (l.source_entry_id,l.target_entry_id))
      AND NOT EXISTS(SELECT FROM public.user_card_known_marks k WHERE k.user_id=l.user_id AND k.entry_id IN (l.source_entry_id,l.target_entry_id))
    ORDER BY l.user_id,l.target_entry_id
  LOOP
    n:=n+1;
    PERFORM set_config('request.jwt.claim.sub',f.uid::text,true);
    INSERT INTO public.word_lists(language_code,primary_language_code,slug,name)
      VALUES(f.lang,f.lang,gen_random_uuid()::text,'Linked fixture') RETURNING id INTO list_id_test;
    INSERT INTO public.word_list_items(list_id,word_id) VALUES(list_id_test,f.src);
    INSERT INTO public.user_word_lists(user_id,name,language_code,primary_language_code)
      VALUES(f.uid,gen_random_uuid()::text,f.lang,f.lang) RETURNING id INTO own_list;
    INSERT INTO public.user_word_list_items(list_id,word_id) VALUES(own_list,f.src),(own_list,f.dst);
    ASSERT (public.get_scenario_stats(f.uid,'understanding',list_id_test,'curated')->>'total')::int=1;
    ASSERT (public.get_training_stats(f.uid,modes,own_list,'user')->>'totalItems')::int=1;
    DELETE FROM public.user_word_list_items WHERE list_id=own_list AND word_id=f.dst;
    ASSERT public.training_source_keys_v1(f.lang) ? ('user:'||own_list::text),'source picker';
    INSERT INTO public.user_word_list_items(list_id,word_id) VALUES(own_list,f.dst);
    ASSERT (SELECT available_item_count FROM private.training_collection_catalog_cohort_v2(
      f.uid,'',f.lang,NULL,NULL,10,ARRAY[own_list],'owned'))=1,'collection count';
    ASSERT (SELECT array_agg(entry_id) FROM private.training_scheduler_candidates_v2(
      f.uid,modes,list_id_test,'curated','new','new',NULL,NULL,'{}',false,false))=ARRAY[f.dst],'source-only list';
    ASSERT (SELECT array_agg(entry_id) FROM private.training_recipe_eligible_cards_v1(
      f.uid,modes,own_list,'user','new','new',NULL,NULL,'{}',false,false))=ARRAY[f.dst],'mixed list';
    ASSERT NOT EXISTS(SELECT FROM private.training_scheduler_candidates_v2(
      f.uid,modes,list_id_test,'curated','new','new',ARRAY[f.dst],NULL,'{}',false,false)),'excluded schedule';
    session_id_test:=(public.start_training_session(f.uid,modes,list_id_test,'curated','new','{}','5',gen_random_uuid(),1)->>'sessionId')::uuid;
    ASSERT EXISTS(SELECT FROM public.training_session_members WHERE session_id=session_id_test AND entry_id=f.dst),'session';
    FOREACH start_at IN ARRAY ARRAY[f.src,f.dst] LOOP
      BEGIN
        event:=gen_random_uuid();
        receipt:=public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',start_at,modes[1],
          'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT receipt->>'status'='accepted';
        response:=public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',start_at,modes[1],
          'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT response->>'status'='duplicate';
        ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=f.uid AND entry_id=f.src);
        ASSERT (SELECT count(*) FROM public.user_card_status WHERE user_id=f.uid AND entry_id=f.dst AND fsrs_enabled)=2;
        ASSERT (SELECT count(DISTINCT state_revision) FROM public.get_platform_v2_card_states_for_entries(f.uid,ARRAY[f.src,f.dst],modes))=1;
        ASSERT (public.get_meaning_learning_progress_v1(f.src)->'directions')=(public.get_meaning_learning_progress_v1(f.dst)->'directions');
        ASSERT private.training_link_display_v1(f.uid,f.dst,modes[1])=CASE WHEN start_at=f.src THEN f.dst ELSE f.src END;
        BEGIN
          PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',
            CASE WHEN start_at=f.src THEN f.dst ELSE f.src END,modes[1],
            'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
          RAISE EXCEPTION 'Duplicate schedule';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_card_state_conflict'; END;
        RAISE SQLSTATE 'Z0001';
      EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    END LOOP;
    receipt:=public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',f.dst,modes[1],
      'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,session_id_test);
    ASSERT receipt->>'status'='accepted';
    ASSERT private.training_link_display_v1(f.uid,f.dst,modes[1])=f.src;
  END LOOP;
  ASSERT n>0;
  RAISE NOTICE 'Verified both Library starts, duplicate, collection and session for % learners',n;
END
$test$;
ROLLBACK;
