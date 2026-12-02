DO $$
DECLARE
  fn regprocedure := 'public.save_onboarding_preferences_v1(uuid,text,boolean,boolean)'::regprocedure;
BEGIN
  IF NOT has_function_privilege('authenticated', fn, 'EXECUTE')
    OR has_function_privilege('anon', fn, 'EXECUTE')
    OR has_function_privilege('service_role', fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'Invalid grant for onboarding preferences';
  END IF;
END $$;
