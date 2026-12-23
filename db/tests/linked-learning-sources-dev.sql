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
  daily jsonb;
  event uuid;
  n integer:=0;
  start_at uuid;
  mark jsonb;
  resume_revision text;
  alternate uuid;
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
    -- The Library menu has a separate "both directions" mutation and Undo.
    DECLARE
      article uuid;
      fixture_run uuid;
      fixture_dictionary uuid;
      exclusion uuid;
      undo_event uuid;
      existing_mark uuid;
      preserve boolean;
    BEGIN
      FOREACH article IN ARRAY ARRAY[f.src,f.dst] LOOP
        IF private.training_headword_group_v1(article) IS NULL THEN
          SELECT dictionary_id INTO STRICT fixture_dictionary FROM public.word_entries WHERE id=article;
          INSERT INTO private.dictionary_import_runs(dictionary_id,identity_scheme_version,artifact_format_version,
            manifest_checksum,input_checksum,source_record_count,artifact_count,status)
          VALUES(fixture_dictionary,'test-'||article,'test','m','i',1,1,'completed') RETURNING id INTO fixture_run;
          INSERT INTO private.source_entry_bindings(dictionary_id,identity_scheme_version,source_entry_key,source_group_key,
            sense_ordinal,word_entry_id,binding_state,first_seen_run_id,last_seen_run_id,manifest_checksum,
            content_fingerprint_version,content_fingerprint,identity_evidence,reconciliation_decision)
          VALUES(fixture_dictionary,'test-'||article,'entry-'||article,'group-'||article,1,article,'active',
            fixture_run,fixture_run,'m','test','test','{"kind":"test"}','{"decision":"create"}');
        END IF;
      END LOOP;
      FOREACH article IN ARRAY ARRAY[f.src,f.dst] LOOP
        FOREACH preserve IN ARRAY ARRAY[false,true] LOOP
          BEGIN
            existing_mark:=NULL;
            IF preserve THEN
              PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'mark-known',f.dst,modes[1],
                'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
              SELECT id INTO STRICT existing_mark FROM public.user_card_known_marks
                WHERE user_id=f.uid AND entry_id=f.dst AND card_type_id=modes[1] AND cleared_at IS NULL;
            END IF;
            event:=gen_random_uuid();
            receipt:=public.perform_training_headword_exclusion_as_principal_v1(f.uid,'exclude-headword',event,article,NULL,NULL,NULL);
            ASSERT receipt->>'status'='accepted';
            exclusion:=(receipt->>'exclusionId')::uuid;
            ASSERT (SELECT count(*) FROM public.user_card_known_marks
              WHERE user_id=f.uid AND entry_id=f.dst AND cleared_at IS NULL)=2;
            ASSERT NOT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=f.uid AND entry_id=f.src);
            ASSERT EXISTS(SELECT FROM private.training_headword_exclusions x
              JOIN private.meaning_exclusion_known_conversions c ON c.exclusion_id=x.id
              WHERE x.id=exclusion AND x.entry_id=article AND c.entry_id=f.dst
                AND cardinality(c.introduced_mark_ids)=CASE WHEN preserve THEN 1 ELSE 2 END);
            BEGIN
              PERFORM public.perform_training_headword_exclusion_as_principal_v1(f.uid,'exclude-headword',event,
                CASE WHEN article=f.src THEN f.dst ELSE f.src END,NULL,NULL,NULL);
              RAISE EXCEPTION 'changed Known article unexpectedly accepted';
            EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='exclusion_idempotency_conflict'; END;
            IF article=f.src THEN
              BEGIN
                UPDATE public.word_entries SET raw=jsonb_set(coalesce(raw,'{}'::jsonb),'{lexical_v1}',
                  coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true) WHERE id=f.dst;
                ASSERT public.perform_training_headword_exclusion_as_principal_v1(
                  f.uid,'exclude-headword',event,article,NULL,NULL,NULL)=receipt||'{"status":"duplicate"}'::jsonb;
                PERFORM public.perform_training_headword_exclusion_as_principal_v1(
                  f.uid,'restore-headword',gen_random_uuid(),article,NULL,exclusion,NULL);
                RAISE EXCEPTION 'restored inaccessible target';
              EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM='entry_not_accessible'; END;
            END IF;
            undo_event:=gen_random_uuid();
            response:=public.perform_training_headword_exclusion_as_principal_v1(
              f.uid,'restore-headword',undo_event,article,NULL,exclusion,NULL);
            ASSERT response->>'status'='accepted';
            ASSERT public.perform_training_headword_exclusion_as_principal_v1(
              f.uid,'restore-headword',undo_event,article,NULL,exclusion,NULL)=response||'{"status":"duplicate"}'::jsonb;
            ASSERT (SELECT array_agg(id) FROM public.user_card_known_marks
              WHERE user_id=f.uid AND entry_id=f.dst AND cleared_at IS NULL)
              IS NOT DISTINCT FROM CASE WHEN preserve THEN ARRAY[existing_mark] ELSE NULL::uuid[] END;
            ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=f.uid AND entry_id=f.src);
            RAISE SQLSTATE 'Z0001';
          EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
        END LOOP;
      END LOOP;
      RAISE SQLSTATE 'Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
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
    BEGIN
      UPDATE public.word_entries SET raw=jsonb_set(coalesce(raw,'{}'::jsonb),'{lexical_v1}',
        coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true)
        WHERE id=f.src;
      ASSERT NOT EXISTS(SELECT FROM private.training_scheduler_candidates_v2(
        f.uid,modes,list_id_test,'curated','new','new',NULL,NULL,'{}',false,false)), 'editorial reference-only source';
      ASSERT NOT EXISTS(SELECT FROM private.training_recipe_eligible_cards_v1(
        f.uid,modes,list_id_test,'curated','new','new',NULL,NULL,'{}',false,false)), 'reference-only recipe';
      ASSERT (public.get_scenario_stats(f.uid,'understanding',list_id_test,'curated')->>'total')::int=0, 'reference-only scenario count';
      ASSERT (public.get_training_stats(f.uid,modes,list_id_test,'curated')->>'totalItems')::int=0, 'reference-only training count';
      ASSERT (private.training_local_daily_stats_v1(f.uid,modes,list_id_test,'curated','UTC')->>'totalWordsInList')::int=0, 'reference-only daily total';
      RAISE SQLSTATE 'Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    BEGIN
      UPDATE public.word_entries SET raw=jsonb_set(coalesce(raw,'{}'::jsonb),'{lexical_v1}',
        coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true) WHERE id=f.dst;
      ASSERT private.learning_entry_v1(f.uid,f.src) IS NULL, 'unavailable destination must not expose old source state';
      ASSERT (public.get_scenario_stats(f.uid,'understanding',list_id_test,'curated')->>'total')::int=0,
        'unavailable destination must not count as a schedule';
      RAISE SQLSTATE 'Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN
      BEGIN
        DELETE FROM public.dictionary_entitlements WHERE subject_type='user' AND subject_key=f.uid::text
          AND dictionary_id=(SELECT dictionary_id FROM public.word_entries WHERE id=f.dst);
        ASSERT NOT private.entry_access_v1(f.uid,f.dst,'train'), 'fixture must revoke target access';
        BEGIN
          PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',f.src,modes[1],
            'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
          RAISE EXCEPTION 'inaccessible target unexpectedly accepted';
        EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM='entry_not_accessible'; END;
        BEGIN
          PERFORM public.resume_meaning_learning_as_principal_v1(f.uid,f.src,
            public.get_meaning_learning_progress_v1(f.src)->>'revision',gen_random_uuid());
          RAISE EXCEPTION 'inaccessible target unexpectedly resumed';
        EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM='entry_not_accessible'; END;
        ASSERT private.learning_entry_v1(f.uid,f.src) IS NULL, 'target ACL must not expose source schedule';
        ASSERT NOT EXISTS(SELECT FROM private.training_scheduler_candidates_v2(
          f.uid,modes,list_id_test,'curated','new','new',NULL,NULL,'{}',false,false)), 'target ACL queue';
        ASSERT (public.get_scenario_stats(f.uid,'understanding',list_id_test,'curated')->>'total')::int=0, 'target ACL scenario';
        ASSERT (public.get_training_stats(f.uid,modes,list_id_test,'curated')->>'totalItems')::int=0, 'target ACL stats';
        ASSERT coalesce((SELECT available_item_count FROM private.training_collection_catalog_cohort_v2(
          f.uid,'',f.lang,NULL,NULL,10,ARRAY[own_list],'owned')),0)=0, 'target ACL catalog';
        RAISE SQLSTATE 'Z0001';
      EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    END IF;
    ASSERT NOT EXISTS(SELECT FROM private.training_scheduler_candidates_v2(
      f.uid,modes,list_id_test,'curated','new','new',ARRAY[f.dst],NULL,'{}',false,false)),'excluded schedule';
    session_id_test:=(public.start_training_session(f.uid,modes,list_id_test,'curated','new','{}','5',gen_random_uuid(),1)->>'sessionId')::uuid;
    ASSERT EXISTS(SELECT FROM public.training_session_members WHERE session_id=session_id_test AND entry_id=f.dst),'session';
    FOREACH start_at IN ARRAY ARRAY[f.src,f.dst] LOOP
      alternate:=CASE WHEN start_at=f.src THEN f.dst ELSE f.src END;
      BEGIN
        PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'mark-known',start_at,modes[1],
          'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
        resume_revision:=public.get_meaning_learning_progress_v1(start_at)->>'revision';
        event:=gen_random_uuid();
        receipt:=public.resume_meaning_learning_as_principal_v1(f.uid,start_at,resume_revision,event);
        ASSERT receipt->>'status'='accepted' AND (receipt#>>'{progress,entryId}')::uuid=start_at;
        ASSERT NOT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=f.uid AND entry_id=f.dst AND cleared_at IS NULL);
        ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=f.uid AND entry_id=f.src);
        ASSERT (SELECT count(*) FROM public.user_card_status WHERE user_id=f.uid AND entry_id=f.dst AND fsrs_enabled)=2;
        ASSERT public.resume_meaning_learning_as_principal_v1(f.uid,start_at,resume_revision,event)=receipt||'{"status":"duplicate"}'::jsonb;
        BEGIN
          PERFORM public.resume_meaning_learning_as_principal_v1(f.uid,alternate,resume_revision,event);
          RAISE EXCEPTION 'changed resume article unexpectedly accepted';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='meaning_resume_idempotency_conflict'; END;
        BEGIN
          PERFORM public.resume_meaning_learning_as_principal_v1(f.uid,start_at,resume_revision,gen_random_uuid());
          RAISE EXCEPTION 'stale resume unexpectedly accepted';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='meaning_progress_conflict'; END;
        RAISE SQLSTATE 'Z0001';
      EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
      BEGIN
        mark:=public.perform_platform_v2_card_action_as_principal(f.uid,'mark-known',start_at,modes[1],
          'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid)->'card';
        event:=gen_random_uuid();
        receipt:=public.perform_platform_v2_card_action_as_principal(f.uid,'undo-known',start_at,modes[1],
          mark->>'stateRevision',(mark#>>'{knownMark,markId}')::uuid,mark#>>'{knownMark,revision}',NULL,
          event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT receipt->>'status'='accepted';
        response:=public.perform_platform_v2_card_action_as_principal(f.uid,'undo-known',start_at,modes[1],
          mark->>'stateRevision',(mark#>>'{knownMark,markId}')::uuid,mark#>>'{knownMark,revision}',NULL,
          event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT response=receipt||'{"status":"duplicate"}'::jsonb;
        ASSERT private.training_link_display_v1(f.uid,f.dst,modes[1])=f.dst,'undo must not advance display';
        BEGIN
          PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'undo-known',alternate,modes[1],
            mark->>'stateRevision',(mark#>>'{knownMark,markId}')::uuid,mark#>>'{knownMark,revision}',NULL,
            event,NULL,'first_party',NULL,NULL::uuid);
          RAISE EXCEPTION 'changed undo article unexpectedly accepted';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_action_idempotency_conflict'; END;
        UPDATE public.word_entries SET raw=jsonb_set(coalesce(raw,'{}'::jsonb),'{lexical_v1}',
          coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true) WHERE id=start_at;
        ASSERT NOT private.entry_access_v1(f.uid,start_at,'train');
        response:=public.perform_platform_v2_card_action_as_principal(f.uid,'undo-known',start_at,modes[1],
          mark->>'stateRevision',(mark#>>'{knownMark,markId}')::uuid,mark#>>'{knownMark,revision}',NULL,
          event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT response=receipt||'{"status":"duplicate"}'::jsonb,'reconcile undo after access loss';
        RAISE SQLSTATE 'Z0001';
      EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
      BEGIN
        event:=gen_random_uuid();
        receipt:=public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',start_at,modes[1],
          'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT receipt->>'status'='accepted';
        BEGIN
          UPDATE public.user_card_status SET next_review_at=now()-interval '1 hour'
            WHERE user_id=f.uid AND entry_id=f.dst AND card_type_id=modes[1];
          ASSERT (private.training_local_daily_stats_v1(f.uid,modes,list_id_test,'curated','UTC')->>'reviewCardsDue')::int=1, 'fixture target is due';
          UPDATE public.word_entries SET raw=jsonb_set(coalesce(raw,'{}'::jsonb),'{lexical_v1}',
            coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true) WHERE id=f.src;
          ASSERT (public.get_training_stats(f.uid,modes,list_id_test,'curated')->>'totalSuccess')::int=0, 'reference-only learned inventory';
          response:=private.training_local_daily_stats_v1(f.uid,modes,list_id_test,'curated','UTC');
          ASSERT (response->>'totalWordsInList')::int=0, 'reference-only current total';
          ASSERT (response->>'totalWordsLearned')::int=0, 'reference-only daily learned inventory';
          ASSERT (response->>'reviewCardsDue')::int=0, 'reference-only due inventory';
          RAISE SQLSTATE 'Z0001';
        EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
        IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN
          BEGIN
            DELETE FROM public.dictionary_entitlements WHERE subject_type='user' AND subject_key=f.uid::text
              AND dictionary_id=(SELECT dictionary_id FROM public.word_entries WHERE id=f.dst);
            ASSERT NOT private.entry_access_v1(f.uid,f.dst,'train'), 'fixture must revoke target access';
            ASSERT NOT EXISTS(SELECT FROM public.get_platform_v2_card_states_for_entries(f.uid,ARRAY[f.src],modes)
              WHERE state_revision IS NOT NULL OR known_mark_id IS NOT NULL), 'Library must not expose inaccessible target state';
            RAISE SQLSTATE 'Z0001';
          EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
          daily:=private.training_local_daily_stats_v1(f.uid,modes,own_list,'user','UTC');
          BEGIN
            -- CI's disposable superuser database can emulate an archived
            -- source without changing the normal author archive policy.
            PERFORM set_config('session_replication_role','replica',true);
            UPDATE public.word_entries SET archived_at=now() WHERE id=f.src;
            PERFORM set_config('session_replication_role','origin',true);
            response:=private.training_local_daily_stats_v1(f.uid,modes,own_list,'user','UTC');
            ASSERT response->>'newCardsToday'=daily->>'newCardsToday', 'archived source must not duplicate history';
            ASSERT response->>'reviewCardsDone'=daily->>'reviewCardsDone', 'archived source must not duplicate reviews';
            ASSERT (response->>'totalWordsInList')::int=1, 'active target keeps one schedule';
            RAISE SQLSTATE 'Z0001';
          EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
        END IF;
        response:=public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',start_at,modes[1],
          'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
        ASSERT response->>'status'='duplicate';
        BEGIN
          PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',
            CASE WHEN start_at=f.src THEN f.dst ELSE f.src END,modes[1],
            'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
          RAISE EXCEPTION 'changed presentation unexpectedly accepted';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_action_idempotency_conflict'; END;
        IF start_at=f.src THEN
          BEGIN
            IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN
              DELETE FROM public.dictionary_entitlements WHERE subject_type='user' AND subject_key=f.uid::text
                AND dictionary_id=(SELECT dictionary_id FROM public.word_entries WHERE id=f.src);
            ELSE
              UPDATE public.word_entries SET raw=jsonb_set(coalesce(raw,'{}'::jsonb),'{lexical_v1}',
                coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true) WHERE id=f.src;
            END IF;
            ASSERT NOT private.entry_access_v1(f.uid,f.src,'train'), 'fixture must revoke source access';
            response:=public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',start_at,modes[1],
              'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
            ASSERT response->>'status'='duplicate', 'receipt remains reconcilable after access loss';
            BEGIN
              PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'start-learning',start_at,modes[1],
                'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
              RAISE EXCEPTION 'new action unexpectedly accepted';
            EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM='entry_not_accessible'; END;
            RAISE SQLSTATE 'Z0001';
          EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
        END IF;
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
        -- The original list is retained, including when both articles belong
        -- to it. Direction values and material counts use one schedule.
        BEGIN
          event:=gen_random_uuid();
          INSERT INTO auth.sessions(id,user_id,created_at) VALUES(event,f.uid,clock_timestamp());
          PERFORM set_config('request.jwt.claim.session_id',event::text,true);
          response:=public.get_word_progress_v1(f.lang,'{}',NULL,own_list);
          ASSERT jsonb_array_length(response)=1 AND (response->0->>'direct')::int>0
            AND response->0->'lists'=jsonb_build_array(own_list), 'mixed topic progress';
          ASSERT public.get_training_material_progress_v1(f.lang)->'materials'
            @> jsonb_build_array(jsonb_build_object('id',own_list,'total',1,'started',1)), 'mixed material progress';
          DELETE FROM public.user_word_list_items WHERE list_id=own_list AND word_id=f.dst;
          response:=public.get_word_progress_v1(f.lang,'{}',f.src,own_list);
          ASSERT jsonb_array_length(response)=1 AND response->0->>'id'=f.src::text
            AND (response->0->>'direct')::int>0 AND response->0->>'word'=
              (SELECT headword FROM public.word_entries WHERE id=f.src), 'source-only word progress';
          ASSERT public.get_training_material_progress_v1(f.lang)->'materials'
            @> jsonb_build_array(jsonb_build_object('id',own_list,'total',1,'started',1)), 'source-only material progress';
          -- Direct lookup remains article-specific. A revoked or disabled
          -- target cannot disclose its state through a visible source.
          ASSERT public.get_word_progress_v1(f.lang,'{}',f.dst,own_list)='[]'::jsonb,
            'collection membership must not be invented';
          IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN
            BEGIN
              DELETE FROM public.dictionary_entitlements WHERE subject_type='user' AND subject_key=f.uid::text
                AND dictionary_id=(SELECT dictionary_id FROM public.word_entries WHERE id=f.dst);
              ASSERT public.get_word_progress_v1(f.lang,'{}',f.src,own_list)='[]'::jsonb,
                'inaccessible target word progress';
              ASSERT NOT (public.get_training_material_progress_v1(f.lang)->'materials'
                @> jsonb_build_array(jsonb_build_object('id',own_list))), 'inaccessible target material progress';
              RAISE SQLSTATE 'Z0001';
            EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
          END IF;
          UPDATE public.user_settings SET material_preferences=jsonb_set(material_preferences,
            '{disabledDictionaryIds}',jsonb_build_array((SELECT dictionary_id FROM public.word_entries WHERE id=f.dst)))
            WHERE user_id=f.uid;
          ASSERT public.get_word_progress_v1(f.lang,'{}',f.src,own_list)='[]'::jsonb, 'disabled target word progress';
          ASSERT NOT (public.get_training_material_progress_v1(f.lang)->'materials'
            @> jsonb_build_array(jsonb_build_object('id',own_list))), 'disabled target material progress';
          RAISE SQLSTATE 'Z0001';
        EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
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
