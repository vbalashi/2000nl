DO $$
DECLARE
  v_guard regprocedure := 'private.guard_training_start_generation(uuid,uuid,bigint,boolean)'::regprocedure;
  v_reader regprocedure := 'public.read_training_start_generation(uuid)'::regprocedure;
  v_start regprocedure;
BEGIN
  IF has_function_privilege('authenticated', v_guard, 'EXECUTE')
    OR has_function_privilege('anon', v_reader, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', v_reader, 'EXECUTE') THEN
    RAISE EXCEPTION 'DB439 training Start generation permissions are incorrect';
  END IF;

  FOREACH v_start IN ARRAY ARRAY[
    'public.start_training_session(uuid,text[],uuid,text,text,jsonb,text,uuid,integer,bigint)'::regprocedure,
    'public.start_platform_v2_idiom_training_session(uuid,text,text,uuid,uuid,text,text,jsonb,integer,bigint)'::regprocedure,
    'public.start_platform_v2_translation_training_session_scoped(uuid,text,uuid,uuid,text,text,jsonb,integer,bigint)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', v_start, 'EXECUTE')
      OR NOT has_function_privilege('authenticated', v_start, 'EXECUTE')
      OR position('private.guard_training_start_generation' IN pg_get_functiondef(v_start)) = 0 THEN
      RAISE EXCEPTION 'DB439 guarded training Start is invalid: %', v_start;
    END IF;
  END LOOP;
END $$;
