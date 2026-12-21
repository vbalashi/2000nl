DO $probe$
DECLARE
  target regprocedure;
BEGIN
  FOREACH target IN ARRAY ARRAY['public.word_games_library_v1()'::regprocedure, 'public.word_games_progress_v1()'::regprocedure,
    'public.word_games_answer_v1(uuid,text,text,text)'::regprocedure] LOOP
    IF has_function_privilege('anon', target, 'EXECUTE')
      OR has_function_privilege('service_role', target, 'EXECUTE')
      OR NOT has_function_privilege('authenticated', target, 'EXECUTE')
      OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = target AND prosecdef
        AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION 'Invalid word games RPC privileges';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_class WHERE oid IN ('private.word_games_progress'::regclass,
      'private.word_games_answers'::regclass) AND relrowsecurity
      AND NOT has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE')) <> 2 THEN
    RAISE EXCEPTION 'Invalid word games table privileges';
  END IF;
END
$probe$;
