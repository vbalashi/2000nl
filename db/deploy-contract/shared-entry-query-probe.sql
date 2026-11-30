DO $probe$
DECLARE
  lookup regprocedure := 'private.shared_author_entry_ids_v1(uuid,uuid[])'::regprocedure;
  definition text := pg_get_functiondef(lookup);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid = lookup AND prosecdef AND provolatile = 's'
      AND proconfig @> ARRAY['search_path=pg_catalog, public, private, pg_temp']
  ) OR has_function_privilege('anon', lookup, 'EXECUTE')
    OR has_function_privilege('authenticated', lookup, 'EXECUTE')
    OR has_function_privilege('service_role', lookup, 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected shared entry lookup security boundary';
  END IF;
  IF strpos(definition, 'private.collection_access_paths_for_user_v1(p_user_id)') = 0
     OR strpos(definition, 'dictionary.owner_user_id = candidate.owner_user_id') = 0
     OR strpos(definition, 'private.active_word_entries') = 0
     OR strpos(definition, 'dictionary.kind = ''user''') = 0
     OR strpos(definition, 'entry.management_kind = ''user''') = 0
     OR strpos(definition, 'membership.list_id = scope.collection_id') = 0
     OR strpos(definition, 'membership.word_id = requested.id') = 0
     OR strpos(definition, 'scope.collection_id = item.list_id') = 0
     OR strpos(definition, 'unnest(p_entry_ids)') = 0
     OR strpos(definition, 'WHERE p_entry_ids IS NULL') = 0
     OR strpos(definition, 'WHERE p_entry_ids IS NOT NULL') = 0 THEN
    RAISE EXCEPTION 'Unexpected shared entry lookup scope or query branches';
  END IF;
END
$probe$;
