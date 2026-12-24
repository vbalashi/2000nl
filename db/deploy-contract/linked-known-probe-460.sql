DO $$
DECLARE
  writer regprocedure;
  body text;
BEGIN
  FOREACH writer IN ARRAY ARRAY[
    'public.set_training_known_directions_as_principal_v1(uuid,uuid,uuid,text,text[],text,uuid)'::regprocedure,
    'public.set_training_known_directions_as_principal_v1(uuid,uuid,uuid,text,text[],text,uuid,uuid)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',writer,'EXECUTE')
      OR has_function_privilege('authenticated',writer,'EXECUTE')
      OR NOT has_function_privilege('service_role',writer,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=writer AND prosecdef
        AND proconfig @> ARRAY['search_path=pg_catalog, public, private, extensions, pg_temp']) THEN
      RAISE EXCEPTION 'Invalid Known choice privileges for %',writer;
    END IF;
    body := pg_get_functiondef(writer);
    IF position('private.record_training_link_answer_v1' IN body)=0
      OR position('p_displayed_entry_id' IN body)=0
      OR position('known_choice_idempotency_conflict' IN body)=0
      OR position('private.consume_training_session_member' IN body)=0 THEN
      RAISE EXCEPTION 'Missing linked Known choice checks for %',writer;
    END IF;
  END LOOP;
  body := pg_get_functiondef('private.perform_platform_v2_card_action_session_latch_v1(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid)'::regprocedure);
  IF position($check$v_consumption->>'status'='duplicate' AND v_response->>'status'='accepted'$check$ IN body)=0 THEN
    RAISE EXCEPTION 'Missing consumed member guard for new training actions';
  END IF;
END $$;
