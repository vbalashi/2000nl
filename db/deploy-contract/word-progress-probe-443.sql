-- Read-only contract for the authenticated progress projection and its helper.
DO $probe$
DECLARE
  reader regprocedure := 'public.get_word_progress_v1(text,uuid[],uuid,uuid)'::regprocedure;
  helper regprocedure := 'private.word_progress_direction_v1(boolean,boolean,boolean,numeric,numeric)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', reader, 'EXECUTE')
    OR has_function_privilege('service_role', reader, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', reader, 'EXECUTE')
    OR has_function_privilege('anon', helper, 'EXECUTE')
    OR has_function_privilege('authenticated', helper, 'EXECUTE')
    OR has_function_privilege('service_role', helper, 'EXECUTE')
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = reader AND prosecdef AND provolatile = 's'
      AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION 'DB443 word progress privileges are incorrect';
  END IF;
END
$probe$;
