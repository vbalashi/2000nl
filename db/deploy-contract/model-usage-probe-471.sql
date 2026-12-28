DO $usage$
DECLARE
  storage regclass;
  writer regprocedure := 'public.record_model_usage_v1(uuid,uuid,timestamptz,text,text,integer,integer,boolean,boolean,jsonb)'::regprocedure;
BEGIN
  FOREACH storage IN ARRAY ARRAY['private.model_requests'::regclass,'private.model_attempts'::regclass,
      'private.model_request_hours'::regclass,'private.model_attempt_hours'::regclass] LOOP
    IF EXISTS (SELECT FROM pg_class WHERE oid=storage AND relkind='r' AND NOT relrowsecurity)
      OR has_table_privilege('authenticated',storage,'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('anon',storage,'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('service_role',storage,'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'unexpected_model_usage_access';
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=writer AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog'])
    OR has_function_privilege('anon',writer,'EXECUTE')
    OR has_function_privilege('authenticated',writer,'EXECUTE')
    OR has_function_privilege('authenticator',writer,'EXECUTE')
    OR has_function_privilege('supabase_auth_admin',writer,'EXECUTE')
    OR NOT has_function_privilege('service_role',writer,'EXECUTE') THEN
    RAISE EXCEPTION 'unexpected_model_usage_writer';
  END IF;
END $usage$;
