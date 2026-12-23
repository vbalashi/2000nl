-- Disposable fixture with applied links, enabled dictionaries and at least
-- one active target per learner. All mutations are rolled back.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL request.jwt.claim.role = 'service_role';
DO $test$
DECLARE
  f record;
  session uuid;
  answer uuid;
  rev text;
  receipt jsonb;
  duplicate jsonb;
  learner_count integer := 0;
  dir constant text := 'word-to-definition';
  observed uuid;
BEGIN
  ASSERT NOT has_table_privilege('authenticated','private.training_link_presentations','SELECT');
  ASSERT NOT has_table_privilege('service_role','private.training_link_presentations','SELECT');
  ASSERT NOT has_function_privilege('authenticated',
    'public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid,uuid)','EXECUTE');
  FOR f IN
    SELECT DISTINCT ON (l.user_id) l.*,s.state_revision::text AS rev
    FROM private.training_links l
    JOIN public.user_card_status s ON s.user_id=l.user_id
      AND s.entry_id=l.target_entry_id AND s.card_type_id=dir
    WHERE s.fsrs_enabled AND NOT s.hidden AND (s.frozen_until IS NULL OR s.frozen_until<=now())
      AND NOT EXISTS (SELECT FROM public.user_card_known_marks m WHERE m.user_id=l.user_id
        AND m.entry_id=l.target_entry_id AND m.card_type_id=dir AND m.cleared_at IS NULL)
      AND private.training_link_display_v1(l.user_id,l.target_entry_id,dir)=l.target_entry_id
      AND private.entry_access_v1(l.user_id,l.source_entry_id,'train')
    ORDER BY l.user_id,l.source_entry_id
  LOOP
    learner_count:=learner_count+1;
    PERFORM set_config('request.jwt.claim.sub',f.user_id::text,true);
    BEGIN
      UPDATE public.user_card_status SET seen_count=seen_count
        WHERE user_id=f.user_id AND entry_id=f.source_entry_id;
      RAISE EXCEPTION 'Source update unexpectedly succeeded';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='training_pair_excluded'; END;
    BEGIN
      PERFORM public.handle_card_review(f.user_id,f.target_entry_id,dir,'success',gen_random_uuid());
      RAISE EXCEPTION 'Legacy review unexpectedly succeeded';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_card_state_conflict'; END;
    -- The explicit, first-party training path also supports sessions without a plan.
    receipt:=public.perform_platform_v2_card_action_as_principal(f.user_id,'mark-known',
      f.target_entry_id,dir,f.rev,NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL,f.target_entry_id);
    ASSERT receipt->>'status'='accepted';
    ASSERT private.training_link_display_v1(f.user_id,f.target_entry_id,dir)=f.source_entry_id;
    receipt:=public.perform_platform_v2_card_action_as_principal(f.user_id,'undo-known',
      f.target_entry_id,dir,receipt#>>'{card,stateRevision}',(receipt#>>'{card,knownMark,markId}')::uuid,
      receipt#>>'{card,knownMark,revision}',NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL);
    ASSERT receipt->>'status'='accepted';
    ASSERT private.training_link_display_v1(f.user_id,f.target_entry_id,dir)=f.target_entry_id;
    rev:=receipt#>>'{card,stateRevision}';
    FOREACH observed IN ARRAY ARRAY[f.target_entry_id,f.source_entry_id,f.target_entry_id] LOOP
      INSERT INTO public.training_sessions(user_id,session_size,card_type_ids,card_filter,
        planned_review,planned_total,requested_total,exercise_family)
      VALUES(f.user_id,'5',ARRAY[dir],'review',1,1,5,'meaning') RETURNING id INTO session;
      INSERT INTO public.training_session_members(session_id,ordinal,entry_id,card_type_id,queue_source)
        VALUES(session,1,f.target_entry_id,dir,'review');
      INSERT INTO public.training_active_runs(user_id,session_id,generation) VALUES(f.user_id,session,1)
        ON CONFLICT(user_id) DO UPDATE SET session_id=excluded.session_id,
          generation=training_active_runs.generation+1;
      answer:=gen_random_uuid();
      BEGIN
        PERFORM public.perform_platform_v2_card_action_as_principal(f.user_id,'review-card',
          f.target_entry_id,dir,rev,NULL,NULL,'success',answer,NULL,'first_party',NULL,session,gen_random_uuid());
        RAISE EXCEPTION 'Unbound display unexpectedly succeeded';
      EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_card_state_conflict'; END;
      ASSERT NOT EXISTS (SELECT FROM public.platform_v2_action_receipts
                         WHERE user_id=f.user_id AND client_event_id=answer);
      receipt:=public.perform_platform_v2_card_action_as_principal(f.user_id,'review-card',
        f.target_entry_id,dir,rev,NULL,NULL,'success',answer,NULL,'first_party',NULL,session,observed);
      ASSERT receipt->>'status'='accepted';
      duplicate:=public.perform_platform_v2_card_action_as_principal(f.user_id,'review-card',
        f.target_entry_id,dir,rev,NULL,NULL,'success',answer,NULL,'first_party',NULL,session,observed);
      ASSERT duplicate->>'status'='duplicate';
      ASSERT duplicate->>'eventId'=receipt->>'eventId';
      ASSERT (SELECT count(*) FROM public.user_review_log
              WHERE turn_id=answer AND word_id=f.target_entry_id AND mode=dir)=1;
      ASSERT private.training_link_last_display_v1(f.user_id,f.target_entry_id,dir,f.run_id)=observed;
      ASSERT private.training_link_display_v1(f.user_id,f.target_entry_id,'definition-to-word')=f.target_entry_id;
      rev:=receipt#>>'{card,stateRevision}';
    END LOOP;
  END LOOP;
  ASSERT learner_count>0;
  RAISE NOTICE 'Verified linked review, retry, stale display, undo, direction and source guards for % learners',learner_count;
END
$test$;
ROLLBACK;
