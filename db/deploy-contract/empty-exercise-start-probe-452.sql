DO $$
DECLARE
  routine regprocedure;
  body text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.start_platform_v2_idiom_training_session_v1(uuid,text,text,uuid)'::regprocedure,
    'private.start_platform_v2_idiom_training_session_v2(uuid,text,text,uuid,uuid,text,text,jsonb,integer)'::regprocedure,
    'private.start_platform_v2_translation_training_session_v1(uuid,text,uuid)'::regprocedure,
    'private.start_platform_v2_translation_training_session_v2(uuid,text,uuid,uuid,text,text,jsonb,integer)'::regprocedure
  ] LOOP
    body := pg_get_functiondef(routine);
    IF has_function_privilege('authenticated', routine, 'EXECUTE')
      OR has_function_privilege('anon', routine, 'EXECUTE')
      OR strpos(body, 'FROM private.empty_training_start_receipts') = 0
      OR strpos(body, 'AND is_exercise;') = 0
      OR strpos(body, 'EXCEPTION WHEN SQLSTATE ''P0452''') = 0
      OR strpos(body, 'INSERT INTO private.empty_training_start_receipts') = 0
      OR strpos(body, 'VALUES (p_user_id, p_request_id, true, v_request_hash)') = 0 THEN
      RAISE EXCEPTION 'DB452 invalid exercise start or grants on %', routine;
    END IF;
  END LOOP;
END $$;
