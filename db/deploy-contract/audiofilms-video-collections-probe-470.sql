DO $audiofilms_contract$
DECLARE
  storage regclass;
  rpc regprocedure := 'public.start_audiofilms_video_learning_v1(uuid,uuid,text,text,jsonb,text,text,text,text,text)'::regprocedure;
  reader regprocedure := 'public.get_audiofilms_video_collections_v1(uuid,text,text)'::regprocedure;
  labels regprocedure := 'private.assign_audiofilms_video_labels_v1(uuid,uuid,text,text,text,text,text)'::regprocedure;
BEGIN
  FOREACH storage IN ARRAY ARRAY[
    'private.audiofilms_video_collections'::regclass,
    'private.audiofilms_video_labels'::regclass,
    'private.audiofilms_video_learning_receipts'::regclass
  ] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=storage)
      OR has_table_privilege('authenticated',storage,'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('anon',storage,'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('service_role',storage,'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'DB470 unexpected table access for %',storage;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=reader AND prosecdef AND provolatile='s'
      AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=pg_catalog'])
    OR NOT has_function_privilege('authenticated',reader,'EXECUTE')
    OR has_function_privilege('anon',reader,'EXECUTE')
    OR has_function_privilege('service_role',reader,'EXECUTE') THEN
    RAISE EXCEPTION 'DB470 invalid AudioFilms read boundary';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=rpc AND prosecdef
      AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=pg_catalog'])
    OR NOT has_function_privilege('authenticated',rpc,'EXECUTE')
    OR has_function_privilege('anon',rpc,'EXECUTE')
    OR has_function_privilege('service_role',rpc,'EXECUTE')
    OR has_function_privilege('authenticated',labels,'EXECUTE')
    OR has_function_privilege('anon',labels,'EXECUTE')
    OR has_function_privilege('service_role',labels,'EXECUTE') THEN
    RAISE EXCEPTION 'DB470 invalid AudioFilms write boundary';
  END IF;
END;
$audiofilms_contract$;
