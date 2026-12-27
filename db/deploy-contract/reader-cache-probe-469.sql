DO $reader$
DECLARE claim regprocedure := 'public.begin_reader_work_v1(text,text,uuid,integer,jsonb)'::regprocedure;
  sweep regprocedure := 'private.expire_reader_work_v1()'::regprocedure;
BEGIN
  IF to_regclass('private.provider_reader_expiry') IS NULL OR
    NOT has_function_privilege('service_role',claim,'execute') OR
    has_function_privilege('anon',claim,'execute') OR has_function_privilege('authenticated',claim,'execute') OR
    has_function_privilege('anon',sweep,'execute') OR has_function_privilege('authenticated',sweep,'execute') OR
    has_function_privilege('service_role',sweep,'execute') OR
    position('private.expire_reader_work_v1()' in pg_get_functiondef('provider_housekeeping.run_provider_housekeeping_v1(text)'::regprocedure))=0 OR
    position('public.begin_provider_work_v1' in pg_get_functiondef(claim))=0 OR
    position('720 hours' in pg_get_functiondef(claim))=0 OR position('SKIP LOCKED' in pg_get_functiondef(sweep))=0
  THEN RAISE EXCEPTION 'invalid_reader_cache_contract'; END IF;
END $reader$;
