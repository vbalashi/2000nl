\set ON_ERROR_STOP on
-- Isolated linked fixture with two live recall directions and enabled editions.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
CREATE FUNCTION pg_temp.known_plan(learner uuid,card uuid,dir text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE sid uuid;
BEGIN
  INSERT INTO public.training_sessions(user_id,session_size,card_type_ids,card_filter,
      planned_review,planned_total,requested_total,exercise_family)
    VALUES(learner,'5',ARRAY[dir],'review',1,1,5,'meaning') RETURNING id INTO sid;
  INSERT INTO public.training_session_members(session_id,ordinal,entry_id,card_type_id,queue_source)
    VALUES(sid,1,card,dir,'review');
  INSERT INTO public.training_active_runs(user_id,session_id,generation) VALUES(learner,sid,1)
    ON CONFLICT(user_id) DO UPDATE SET session_id=excluded.session_id,
      generation=training_active_runs.generation+1;
  RETURN sid;
END $$;

DO $test$
DECLARE
  f record;
  modes constant text[]:=ARRAY['word-to-definition','definition-to-word'];
  dir text;
  unavailable text;
  sibling text;
  shown uuid;
  sid uuid;
  event uuid;
  grade_event uuid;
  state text;
  rev text;
  receipt jsonb;
  duplicate jsonb;
  choice text[];
  n integer:=0;
BEGIN
  SELECT l.user_id uid,l.target_entry_id dst,l.source_entry_id src,l.run_id run
  INTO STRICT f FROM private.training_links l
  WHERE (SELECT count(*) FROM public.user_card_status s WHERE s.user_id=l.user_id
      AND s.entry_id=l.target_entry_id AND s.card_type_id=ANY(modes)
      AND s.fsrs_enabled AND NOT s.hidden AND s.frozen_until IS NULL)=2
    AND NOT EXISTS (SELECT FROM public.user_card_known_marks m WHERE m.user_id=l.user_id
      AND m.entry_id=l.target_entry_id AND m.cleared_at IS NULL)
    AND NOT EXISTS (SELECT FROM private.training_link_presentations a WHERE a.user_id=l.user_id
      AND a.target_entry_id=l.target_entry_id AND a.run_id=l.run_id)
    AND private.entry_access_v1(l.user_id,l.source_entry_id,'train')
    AND private.training_link_display_v1(l.user_id,l.target_entry_id,modes[1])=l.target_entry_id
  ORDER BY l.user_id,l.target_entry_id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',f.uid::text,true);
  FOREACH dir IN ARRAY modes LOOP
    sibling:=CASE WHEN dir=modes[1] THEN modes[2] ELSE modes[1] END;
    -- A link can retire a queued source while the editor is open. An
    -- empty choice performs no mark action, so it needs the same guard.
    BEGIN
      DELETE FROM private.training_links WHERE user_id=f.uid AND source_entry_id=f.src;
      sid:=pg_temp.known_plan(f.uid,f.src,dir);
      rev:=public.get_meaning_learning_progress_v1(f.src)->>'revision';
      INSERT INTO private.training_links(user_id,source_entry_id,target_entry_id,run_id,use_in_collections)
        VALUES(f.uid,f.src,f.dst,f.run,true);
      BEGIN
        PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.src,sid,dir,
          ARRAY[]::text[],rev,gen_random_uuid(),f.src);
        RAISE EXCEPTION 'Retired source consumed';
      EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='training_pair_excluded'; END;
      ASSERT NOT EXISTS(SELECT FROM public.training_session_members WHERE session_id=sid AND consumed_at IS NOT NULL);
      RAISE SQLSTATE 'Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    FOREACH unavailable IN ARRAY ARRAY['hidden','frozen'] LOOP
      BEGIN
        sid:=pg_temp.known_plan(f.uid,f.dst,dir);
        UPDATE public.user_card_status SET hidden=unavailable='hidden',
          frozen_until=CASE WHEN unavailable='frozen' THEN now()+interval '1 day' END
          WHERE user_id=f.uid AND entry_id=f.dst AND card_type_id=dir;
        rev:=public.get_meaning_learning_progress_v1(f.dst)->>'revision';
        BEGIN
          PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,
            ARRAY[sibling],rev,gen_random_uuid());
          RAISE EXCEPTION 'Unavailable current direction consumed';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_action_not_available',SQLERRM; END;
        ASSERT NOT EXISTS(SELECT FROM public.training_session_members WHERE session_id=sid AND consumed_at IS NOT NULL);
        RAISE SQLSTATE 'Z0001';
      EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    END LOOP;
    FOREACH shown IN ARRAY ARRAY[f.dst,f.src] LOOP
      FOR choice IN SELECT unnest_choice FROM (VALUES (ARRAY[dir]),(ARRAY[sibling,dir]),
          (ARRAY[sibling]),(ARRAY[]::text[])) AS choices(unnest_choice) LOOP
        BEGIN
          IF shown=f.src THEN
            sid:=pg_temp.known_plan(f.uid,f.dst,dir);
            SELECT state_revision::text INTO STRICT rev FROM public.user_card_status
              WHERE user_id=f.uid AND entry_id=f.dst AND card_type_id=dir;
            PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'review-card',
              f.dst,dir,rev,NULL,NULL,'success',gen_random_uuid(),NULL,'first_party',NULL,sid,f.dst);
          END IF;
          ASSERT private.training_link_display_v1(f.uid,f.dst,dir)=shown;
          sid:=pg_temp.known_plan(f.uid,f.dst,dir);
          event:=gen_random_uuid();
          rev:=public.get_meaning_learning_progress_v1(f.dst)->>'revision';
          IF shown=f.src THEN
            BEGIN
              PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event);
              RAISE EXCEPTION 'Legacy client used a stale article';
            EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_card_state_conflict'; END;
            BEGIN
              UPDATE public.word_entries SET raw=jsonb_set(raw,'{lexical_v1}',
                coalesce(raw->'lexical_v1','{}'::jsonb)||'{"reference_only":true}'::jsonb,true)
                WHERE id=f.src;
              ASSERT NOT private.entry_access_v1(f.uid,f.src,'train');
              PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event,shown);
              RAISE EXCEPTION 'Revoked article accepted';
            EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_card_state_conflict'; END;
          END IF;
          BEGIN
            PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event,
              CASE WHEN shown=f.dst THEN f.src ELSE f.dst END);
            RAISE EXCEPTION 'Wrong article accepted';
          EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_card_state_conflict'; END;
          ASSERT NOT EXISTS(SELECT FROM public.training_session_members WHERE session_id=sid AND consumed_at IS NOT NULL);
          ASSERT NOT EXISTS(SELECT FROM private.training_known_choice_events WHERE user_id=f.uid AND client_event_id=event);
          ASSERT public.get_meaning_learning_progress_v1(f.dst)->>'revision'=rev;
          IF shown=f.dst THEN
            receipt:=public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event);
          ELSE
            receipt:=public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event,shown);
          END IF;
          ASSERT receipt->>'status'='accepted';
          ASSERT EXISTS(SELECT FROM public.training_session_members WHERE session_id=sid AND consumed_at IS NOT NULL);
          duplicate:=public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event,shown);
          ASSERT duplicate=receipt||'{"status":"duplicate"}'::jsonb;
          BEGIN
            PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,dir,choice,rev,event,
              CASE WHEN shown=f.dst THEN f.src ELSE f.dst END);
            RAISE EXCEPTION 'Changed retry accepted';
          EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='known_choice_idempotency_conflict'; END;
          ASSERT (SELECT count(*) FROM private.training_link_presentations WHERE session_id=sid)=
            CASE WHEN dir=ANY(choice) THEN 1 ELSE 0 END;
          ASSERT (SELECT count(*) FROM public.user_card_known_marks WHERE user_id=f.uid
            AND entry_id=f.dst AND cleared_at IS NULL)=cardinality(choice);
          ASSERT private.training_link_last_display_v1(f.uid,f.dst,sibling,f.run) IS NULL;
          IF dir=ANY(choice) THEN
            ASSERT EXISTS (SELECT FROM private.training_link_presentations a
              JOIN public.user_card_known_marks m ON m.mark_event_id=a.event_id
              WHERE a.session_id=sid AND a.displayed_entry_id=shown AND a.card_type_id=dir
                AND m.entry_id=f.dst AND m.card_type_id=dir);
            ASSERT private.training_link_display_v1(f.uid,f.dst,dir)=
              CASE WHEN shown=f.dst THEN f.src ELSE f.dst END;
            IF NOT sibling=ANY(choice) THEN
              -- Undo the mark from the sibling's editor. It is not a new presentation.
              sid:=pg_temp.known_plan(f.uid,f.dst,sibling);
              PERFORM public.set_training_known_directions_as_principal_v1(f.uid,f.dst,sid,sibling,
                ARRAY[]::text[],public.get_meaning_learning_progress_v1(f.dst)->>'revision',gen_random_uuid(),f.dst);
              ASSERT NOT EXISTS(SELECT FROM private.training_link_presentations WHERE session_id=sid);
              ASSERT private.training_link_display_v1(f.uid,f.dst,dir)=shown;
            END IF;
          ELSE
            -- Empty and sibling-only choices consume the turn without changing
            -- this direction. A delayed grade can still have a valid revision.
            ASSERT private.training_link_display_v1(f.uid,f.dst,dir)=shown;
            SELECT state_revision::text INTO STRICT state FROM public.user_card_status
              WHERE user_id=f.uid AND entry_id=f.dst AND card_type_id=dir;
            grade_event:=gen_random_uuid();
            BEGIN
              PERFORM public.perform_platform_v2_card_action_as_principal(f.uid,'review-card',
                f.dst,dir,state,NULL,NULL,'success',grade_event,NULL,'first_party',NULL,sid,shown);
              RAISE EXCEPTION 'Grade accepted after Known consumed the turn';
            EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='training_session_member_not_available',SQLERRM; END;
            ASSERT NOT EXISTS(SELECT FROM public.platform_v2_action_receipts
              WHERE user_id=f.uid AND client_event_id=grade_event);
            ASSERT NOT EXISTS(SELECT FROM public.user_review_log WHERE user_id=f.uid AND turn_id=grade_event);
            ASSERT (SELECT state_revision::text FROM public.user_card_status
              WHERE user_id=f.uid AND entry_id=f.dst AND card_type_id=dir)=state;
            -- Another session can grade that article. A retry of its own
            -- event still returns the receipt without recording another grade.
            sid:=pg_temp.known_plan(f.uid,f.dst,dir);
            grade_event:=gen_random_uuid();
            receipt:=public.perform_platform_v2_card_action_as_principal(f.uid,'review-card',
              f.dst,dir,state,NULL,NULL,'success',grade_event,NULL,'first_party',NULL,sid,shown);
            duplicate:=public.perform_platform_v2_card_action_as_principal(f.uid,'review-card',
              f.dst,dir,state,NULL,NULL,'success',grade_event,NULL,'first_party',NULL,sid,shown);
            ASSERT receipt->>'status'='accepted' AND duplicate->>'status'='duplicate'
              AND receipt->>'eventId'=duplicate->>'eventId';
            ASSERT (SELECT count(*) FROM public.user_review_log WHERE user_id=f.uid AND turn_id=grade_event)=1;
            ASSERT (SELECT count(*) FROM private.training_link_presentations WHERE session_id=sid)=1;
          END IF;
          RAISE SQLSTATE 'Z0001';
        EXCEPTION WHEN SQLSTATE 'Z0001' THEN n:=n+1; END;
      END LOOP;
    END LOOP;
  END LOOP;
  ASSERT n=16;
  RAISE NOTICE 'Verified % Known choices across both directions and articles',n;
END
$test$;
ROLLBACK;
