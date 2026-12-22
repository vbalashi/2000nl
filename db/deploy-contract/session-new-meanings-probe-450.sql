-- Read-only. The learner receives a count, never direct access to action bindings.
DO $probe$
DECLARE
  reader regprocedure := 'public.get_training_session_new_meanings_v1(uuid)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', reader, 'EXECUTE')
    OR has_function_privilege('service_role', reader, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', reader, 'EXECUTE')
    OR has_table_privilege('authenticated', 'public.training_session_action_bindings', 'SELECT')
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = reader AND prosecdef AND provolatile = 's'
      AND prorettype = 'integer'::regtype AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION 'DB450 session meaning count contract mismatch';
  END IF;
END
$probe$;
