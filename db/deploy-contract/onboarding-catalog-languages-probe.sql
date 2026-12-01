DO $$
BEGIN
  IF to_regprocedure('public.choose_initial_learning_languages_v2(text[],text[])') IS NULL
    OR NOT has_function_privilege('authenticated','public.choose_initial_learning_languages_v2(text[],text[])','EXECUTE')
    OR has_function_privilege('anon','public.choose_initial_learning_languages_v2(text[],text[])','EXECUTE')
    OR has_function_privilege('service_role','public.choose_initial_learning_languages_v2(text[],text[])','EXECUTE') THEN
    RAISE EXCEPTION 'Invalid grant for first-run catalog language selection';
  END IF;
END $$;
