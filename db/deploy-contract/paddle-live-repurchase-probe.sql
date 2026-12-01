DO $$
DECLARE routine text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.claim_paddle_live_checkout_v2(uuid,uuid,text,text,text)',
    'public.claim_enabled_paddle_live_checkout_v2(uuid,uuid,text,text,text)'
  ] LOOP
    IF to_regprocedure(routine) IS NULL
      OR has_function_privilege('anon',routine,'EXECUTE')
      OR has_function_privilege('authenticated',routine,'EXECUTE')
      OR NOT has_function_privilege('service_role',routine,'EXECUTE') THEN
      RAISE EXCEPTION 'Paddle repurchase routine or permissions invalid: %',routine;
    END IF;
  END LOOP;
  IF has_function_privilege('service_role','private.claim_paddle_live_checkout_v2(uuid,uuid,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Paddle repurchase implementation is callable outside its wrappers';
  END IF;
END $$;
