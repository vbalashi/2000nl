DO $probe$
BEGIN
  IF NOT has_function_privilege('authenticated','public.library_source_keys_v1(text)','EXECUTE')
    OR has_function_privilege('anon','public.library_source_keys_v1(text)','EXECUTE')
    OR public.library_source_keys_v1(NULL) <> '[]'::jsonb THEN
    RAISE EXCEPTION 'Invalid library source catalog contract';
  END IF;
END
$probe$;
