DO $probe$
DECLARE routine regprocedure := 'public.assistant_collection_terms_v1(uuid,text,text[])'::regprocedure;
BEGIN
  IF NOT has_function_privilege('service_role',routine,'EXECUTE')
    OR has_function_privilege('authenticated',routine,'EXECUTE')
    OR has_function_privilege('anon',routine,'EXECUTE') THEN
    RAISE EXCEPTION 'Invalid grant for assistant collection term lookup';
  END IF;
END
$probe$;
