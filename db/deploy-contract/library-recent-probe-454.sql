DO $probe$
DECLARE
  target regprocedure;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'private.library_author_edit_v1()'::regprocedure,
    'private.library_recent_ranks_v1(uuid)'::regprocedure,
    'private.library_entry_order_ranks_v2(uuid[],text,uuid)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('authenticated',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])
    THEN RAISE EXCEPTION 'Invalid library recency privileges on %',target; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.word_entries'::regclass
    AND tgfoid='private.library_author_edit_v1()'::regprocedure AND tgenabled='O')
    OR has_table_privilege('authenticated','private.library_author_edits','SELECT')
    OR (SELECT count(*) FROM pg_proc WHERE pronamespace='private'::regnamespace
      AND prosrc LIKE '%private.library_entry_order_ranks_v2(%') <> 5 THEN
    RAISE EXCEPTION 'Incomplete Library recency support';
  END IF;
END
$probe$;
