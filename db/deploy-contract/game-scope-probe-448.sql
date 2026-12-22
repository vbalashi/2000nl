DO $probe$
DECLARE
  target regprocedure := 'public.word_games_scope_v1(uuid[],uuid[],boolean,text,uuid[],jsonb,jsonb)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', target, 'EXECUTE')
    OR has_function_privilege('service_role', target, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', target, 'EXECUTE')
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = target AND prosecdef AND provolatile = 's'
      AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION 'Invalid word games scope RPC privileges';
  END IF;
END
$probe$;
