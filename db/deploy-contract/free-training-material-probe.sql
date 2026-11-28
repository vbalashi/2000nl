DO $probe$
BEGIN
  IF NOT has_function_privilege('authenticated','public.get_training_dictionary_sources_v1(uuid,text)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.read_training_override_entry_v1(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.is_meaning_outside_free_training_v1(uuid)','EXECUTE')
    OR has_function_privilege('anon','public.is_meaning_outside_free_training_v1(uuid)','EXECUTE')
    OR has_function_privilege('anon','public.read_training_override_entry_v1(uuid)','EXECUTE')
    OR has_function_privilege('anon','public.get_training_dictionary_sources_v1(uuid,text)','EXECUTE')
    OR has_function_privilege('authenticated','private.free_training_entries_v1(uuid,uuid,uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'free_training_grant_contract'; END IF;
END
$probe$;
