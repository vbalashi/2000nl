-- Read-only migration contract.
DO $probe$
DECLARE
  routine regprocedure;
BEGIN
  IF position('source_lifecycle' IN pg_get_viewdef('private.active_word_entries'::regclass)) = 0
    OR position('source_lifecycle = ' IN pg_get_viewdef('private.active_word_entries'::regclass)) = 0
    OR NOT EXISTS (
      SELECT 1 FROM pg_policy
      WHERE polrelid = 'public.word_entries'::regclass
        AND polname = 'word_entries_archive_read_fence' AND NOT polpermissive
        AND position('source_lifecycle = ' IN pg_get_expr(polqual, polrelid)) > 0
    ) THEN
    RAISE EXCEPTION 'DB442 source retirement visibility fence is missing';
  END IF;

  FOREACH routine IN ARRAY ARRAY[
    'private.retire_bound_source_entries_v1(uuid,text,uuid,text,jsonb)'::regprocedure,
    'private.refresh_dictionary_search_document_base_v1(uuid,integer)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', routine, 'EXECUTE')
      OR has_function_privilege('authenticated', routine, 'EXECUTE')
      OR has_function_privilege('service_role', routine, 'EXECUTE') THEN
      RAISE EXCEPTION 'DB442 private routine exposed: %', routine;
    END IF;
  END LOOP;

  routine := 'public.refresh_dictionary_search_document(uuid,integer)'::regprocedure;
  IF NOT has_function_privilege('service_role', routine, 'EXECUTE')
    OR has_function_privilege('anon', routine, 'EXECUTE')
    OR has_function_privilege('authenticated', routine, 'EXECUTE')
    OR position('archived_at IS NOT NULL' IN pg_get_functiondef(routine)) = 0
    OR position('source_lifecycle' IN pg_get_functiondef(routine)) = 0
    OR position('search_forms' IN pg_get_functiondef(routine)) = 0 THEN
    RAISE EXCEPTION 'DB442 active search projection contract is missing';
  END IF;

  IF position('entry.source_lifecycle = ''active''' IN pg_get_functiondef(
    'private.current_training_permit_binding_valid_v1(private.training_current_card_permits)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'DB442 current card permit retirement fence is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index
     WHERE indexrelid = 'public.word_forms_word_entry_idx'::regclass
       AND indrelid = 'public.word_forms'::regclass AND indisvalid
  ) THEN
    RAISE EXCEPTION 'DB442 word forms projection index is missing';
  END IF;
  FOREACH routine IN ARRAY ARRAY[
    'private.training_history_entry_access_v1(uuid,uuid)'::regprocedure,
    'public.get_recent_training_activity_v1(integer)'::regprocedure,
    'public.get_recent_training_activity_v2(integer)'::regprocedure
  ] LOOP
    IF position('source_lifecycle' IN pg_get_functiondef(routine)) = 0 THEN
      RAISE EXCEPTION 'DB442 history retirement contract is missing: %', routine;
    END IF;
  END LOOP;
END;
$probe$;
