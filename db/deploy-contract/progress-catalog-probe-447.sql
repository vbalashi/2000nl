DO $probe$
DECLARE
  target regprocedure;
  helper regprocedure := 'private.enabled_training_catalog_v1(uuid,text,uuid[],uuid[],jsonb)'::regprocedure;
BEGIN
  IF has_function_privilege('anon',helper,'EXECUTE')
    OR has_function_privilege('authenticated',helper,'EXECUTE')
    OR has_function_privilege('service_role',helper,'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_proc WHERE oid=helper AND
      (prosecdef OR provolatile <> 's' OR NOT coalesce(proconfig @> ARRAY['search_path=pg_catalog'], false))) THEN
    RAISE EXCEPTION 'Invalid internal training catalog privileges';
  END IF;
  FOREACH target IN ARRAY ARRAY[
    'public.get_enabled_curated_training_list_ids_v1(text)'::regprocedure,
    'public.get_training_material_progress_v1(text)'::regprocedure,
    'public.get_word_progress_v1(text,uuid[],uuid,uuid)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE')
      OR NOT has_function_privilege('authenticated',target,'EXECUTE')
      OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef AND provolatile='s'
        AND CASE WHEN proname='get_word_progress_v1' THEN proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
          ELSE proconfig @> ARRAY['search_path=pg_catalog, public, private, pg_temp'] END) THEN
      RAISE EXCEPTION 'Invalid progress reader privileges for %',target;
    END IF;
  END LOOP;
END
$probe$;
