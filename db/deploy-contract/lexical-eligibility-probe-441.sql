DO $probe$
DECLARE
  policy regprocedure := 'private.dictionary_entry_reference_only_v1(text,jsonb)'::regprocedure;
  routine regprocedure;
BEGIN
  IF has_function_privilege('anon', policy, 'EXECUTE')
    OR has_function_privilege('authenticated', policy, 'EXECUTE')
    OR has_function_privilege('service_role', policy, 'EXECUTE') THEN
    RAISE EXCEPTION 'DB441 reference-only policy function is not private';
  END IF;
  IF NOT private.dictionary_entry_reference_only_v1('source', '{"lexical_v1":{"reference_only":true}}')
    OR private.dictionary_entry_reference_only_v1('source', '{"lexical_v1":{"reference_only":"true"}}')
    OR private.dictionary_entry_reference_only_v1('source', '{"lexical_v1":{"reference_only":false}}')
    OR private.dictionary_entry_reference_only_v1('source', '{}')
    OR private.dictionary_entry_reference_only_v1('user', '{"lexical_v1":{"reference_only":true}}') THEN
    RAISE EXCEPTION 'DB441 reference-only policy semantics are incorrect';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index
    WHERE indexrelid = 'public.word_entries_reference_only_training_idx'::regclass
      AND indrelid = 'public.word_entries'::regclass AND indisvalid AND indpred IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'DB441 reference-only training index is missing';
  END IF;
  FOREACH routine IN ARRAY ARRAY[
    'private.entry_access_v1(uuid,uuid,text)'::regprocedure,
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_extra_source_entries_v1(uuid,uuid,text,jsonb)'::regprocedure,
    'private.training_idiom_source_nodes_v1(uuid,text,uuid,text,jsonb)'::regprocedure,
    'private.training_translation_source_nodes_v1(uuid,uuid,text,jsonb)'::regprocedure,
    'private.current_training_permit_binding_valid_v1(private.training_current_card_permits)'::regprocedure,
    'public.training_source_keys_v1(text)'::regprocedure,
    'public.record_card_view(uuid,uuid,text)'::regprocedure
  ] LOOP
    IF strpos(pg_get_functiondef(routine), 'private.dictionary_entry_reference_only_v1(') = 0 THEN
      RAISE EXCEPTION 'DB441 reference-only policy is missing in %', routine;
    END IF;
  END LOOP;
END
$probe$;
