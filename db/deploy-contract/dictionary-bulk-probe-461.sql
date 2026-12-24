DO $$
DECLARE f regprocedure; body text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.dictionary_bulk_create_v1(uuid,uuid,text[],text,integer,text)'::regprocedure,
    'public.dictionary_bulk_set_state_v1(uuid,text)'::regprocedure,
    'public.dictionary_bulk_status_v1(uuid)'::regprocedure,
    'public.dictionary_bulk_observe_v1(uuid)'::regprocedure,
    'public.dictionary_bulk_counts_v1(uuid)'::regprocedure,
    'public.dictionary_bulk_cancel_v1(uuid)'::regprocedure,
    'public.dictionary_bulk_register_v1(uuid,uuid,text,text,timestamptz,text,text,text,text)'::regprocedure,
    'public.claim_dictionary_bulk_job_v1(uuid)'::regprocedure,
    'public.dictionary_bulk_job_is_active_v1(uuid)'::regprocedure,
    'public.dictionary_bulk_cache_unchanged_v1(uuid)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',f,'execute') OR has_function_privilege('authenticated',f,'execute')
       OR NOT has_function_privilege('service_role',f,'execute')
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=f AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog, public, private, pg_temp']) THEN
      RAISE EXCEPTION 'Invalid translation queue privileges for %',f;
    END IF;
  END LOOP;
  IF has_table_privilege('service_role','private.dictionary_bulk_runs','select')
     OR has_table_privilege('service_role','private.dictionary_bulk_jobs','select')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.dictionary_bulk_runs'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.dictionary_bulk_jobs'::regclass) THEN
    RAISE EXCEPTION 'Invalid bulk queue table privileges';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.claim_dictionary_translation_job_v1()'::regprocedure,
    'public.complete_dictionary_translation_job_v1(uuid,uuid,jsonb,text)'::regprocedure] LOOP
    IF EXISTS (SELECT 1 FROM pg_proc WHERE oid=f AND prosecdef) OR
      NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=f AND proconfig @> ARRAY['search_path=public, pg_temp']) THEN
      RAISE EXCEPTION 'Ordinary translation queue must retain invoker security';
    END IF;
  END LOOP;
  body:=pg_get_functiondef('public.claim_dictionary_translation_job_v1()'::regprocedure);
  IF position('dictionary_bulk_job_is_active_v1' IN body)=0 OR position('pg_advisory_xact_lock(674, 1)' IN body)=0 THEN
    RAISE EXCEPTION 'Missing foreground isolation';
  END IF;
  body:=pg_get_functiondef('public.claim_dictionary_bulk_job_v1(uuid)'::regprocedure);
  IF position('r.max_inflight' IN body)=0 OR position('pg_advisory_xact_lock(674,1)' IN body)=0 THEN
    RAISE EXCEPTION 'Missing bulk concurrency fence';
  END IF;
  body:=pg_get_functiondef('public.complete_dictionary_translation_job_v1(uuid,uuid,jsonb,text)'::regprocedure);
  IF position('dictionary_bulk_cache_unchanged_v1' IN body)=0 OR position('source_row_revision' IN body)=0 THEN
    RAISE EXCEPTION 'Missing bulk publication fence';
  END IF;
END $$;
