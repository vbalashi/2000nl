DO $probe$
BEGIN
  IF NOT has_function_privilege('authenticated','public.training_source_keys_v1(text)','EXECUTE')
    OR has_function_privilege('anon','public.training_source_keys_v1(text)','EXECUTE')
    OR public.training_source_keys_v1(NULL) <> '[]'::jsonb THEN
    RAISE EXCEPTION 'Invalid training source catalog contract';
  END IF;
END
$probe$;
