DO $probe$
BEGIN
  IF has_function_privilege('authenticated', 'private.free_training_collections_v2(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.free_training_entries_v2(uuid,uuid[],uuid)', 'EXECUTE')
    OR EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('public','private')
        AND (strpos(p.prosrc, 'private.free_training_collection_v1(') > 0
          OR strpos(p.prosrc, 'private.free_training_entries_v1(') > 0)
    ) THEN
    RAISE EXCEPTION 'db-contract-gate: multilingual Free entitlement missing or exposed';
  END IF;
END
$probe$;
