DO $collection_progress_contract$
DECLARE
  rpc regprocedure;
  service_only boolean;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'private.words_known_plans'::regclass)
    OR has_table_privilege('authenticated','private.words_known_plans','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon','private.words_known_plans','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','private.words_known_plans','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'DB468 plan storage must remain private';
  END IF;
  FOR rpc, service_only IN VALUES
    ('public.prepare_words_known_as_principal_v1(uuid,uuid[],text,text,uuid[],jsonb,jsonb,boolean,text,text,text[])'::regprocedure,true),
    ('public.read_words_known_as_principal_v1(uuid,uuid)'::regprocedure,true),
    ('public.confirm_words_known_as_principal_v1(uuid,uuid)'::regprocedure,true),
    ('public.undo_words_known_as_principal_v1(uuid,uuid)'::regprocedure,true),
    ('public.read_collection_words_v1(uuid,text,text,boolean)'::regprocedure,false),
    ('public.read_meaning_knowledge_v1(uuid[],text)'::regprocedure,false)
  LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=rpc AND prosecdef
      AND prorettype='jsonb'::regtype AND proconfig IN (ARRAY['search_path=pg_catalog'],ARRAY['search_path=pg_catalog, pg_temp']))
      OR has_function_privilege('anon',rpc,'EXECUTE')
      OR has_function_privilege('authenticated',rpc,'EXECUTE') IS DISTINCT FROM (NOT service_only)
      OR has_function_privilege('service_role',rpc,'EXECUTE') IS DISTINCT FROM service_only THEN
      RAISE EXCEPTION 'DB468 unexpected function contract for %',rpc;
    END IF;
  END LOOP;
END
$collection_progress_contract$;
