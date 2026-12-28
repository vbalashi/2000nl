DO $usage$
DECLARE
  reader regprocedure := 'public.admin_model_usage_v1(integer,text,text,uuid,integer)'::regprocedure;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=reader AND prosecdef AND provolatile='s'
     AND proconfig=ARRAY['search_path=pg_catalog'] AND prorettype='jsonb'::regtype
     AND proargnames=ARRAY['p_days','p_service','p_operation','p_account','p_page'])
    OR has_function_privilege('anon',reader,'EXECUTE')
    OR has_function_privilege('authenticated',reader,'EXECUTE')
    OR has_function_privilege('authenticator',reader,'EXECUTE')
    OR has_function_privilege('supabase_auth_admin',reader,'EXECUTE')
    OR NOT has_function_privilege('service_role',reader,'EXECUTE') THEN
    RAISE EXCEPTION 'unexpected_admin_model_usage_reader';
  END IF;
END $usage$;
