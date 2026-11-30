-- Read-only successor to the DB395 statistics probe. Preserve the original
-- checks on the UTC compatibility helper, private ACLs and both public RPCs.
DO $probe$
DECLARE
  legacy regprocedure := 'private.get_detailed_training_stats_utc_legacy_v1(uuid,text[],uuid,text)'::regprocedure;
  scoped regprocedure := 'private.training_local_daily_stats_v1(uuid,text[],uuid,text,text)'::regprocedure;
  compat regprocedure := 'public.get_detailed_training_stats(uuid,text[],uuid,text)'::regprocedure;
  reader regprocedure := 'public.get_detailed_training_stats(uuid,text[],uuid,text,text)'::regprocedure;
  signature regprocedure;
  legacy_check constant text := 'w.dictionary_id = ANY(ARRAY( SELECT d.id FROM public.dictionaries d WHERE public.can_access_dictionary(p_user_id, d.id, ''read'') ))';
  definition text;
BEGIN
  definition := regexp_replace(pg_get_functiondef(legacy), '[[:space:]]+', ' ', 'g');
  IF cardinality(string_to_array(definition, legacy_check)) <> 8
     OR strpos(definition, 'can_access_dictionary(p_user_id, w.dictionary_id, ''read'')') <> 0 THEN
    RAISE EXCEPTION 'Unexpected dictionary checks in %', legacy;
  END IF;

  definition := pg_get_functiondef(scoped);
  IF strpos(definition, 'scope_dictionaries AS MATERIALIZED') = 0
     OR strpos(definition, 'SELECT DISTINCT dictionary_id FROM scoped_entries') = 0
     OR strpos(definition, 'public.can_access_dictionary(p_user_id, dictionary_id, ''read'')') = 0
     OR cardinality(string_to_array(definition, 'can_access_dictionary(')) <> 2
     OR strpos(definition, 'list.user_id = p_user_id') = 0
     OR strpos(definition, 'dictionary_id IN (SELECT dictionary_id FROM readable_dictionaries)') = 0 THEN
    RAISE EXCEPTION 'Unexpected scoped dictionary checks in %', scoped;
  END IF;

  IF strpos(pg_get_functiondef(compat), 'RETURN public.get_detailed_training_stats(') = 0 THEN
    RAISE EXCEPTION 'Unexpected training statistics compatibility reader in %', compat;
  END IF;
  definition := pg_get_functiondef(reader);
  IF strpos(definition, 'p_user_id IS DISTINCT FROM (SELECT auth.uid())') = 0
     OR strpos(definition, 'RETURN private.training_local_daily_stats_v1(') = 0
     OR strpos(definition, 'get_detailed_training_stats_utc_legacy_v1(') <> 0 THEN
    RAISE EXCEPTION 'Unexpected statistics reader or principal check in %', reader;
  END IF;

  FOREACH signature IN ARRAY ARRAY[legacy, scoped] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE')
       OR has_function_privilege('authenticated', signature, 'EXECUTE')
       OR has_function_privilege('service_role', signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected private training statistics grants on %', signature;
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[compat, reader] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', signature, 'EXECUTE')
       OR NOT has_function_privilege('service_role', signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected training statistics grants on %', signature;
    END IF;
  END LOOP;
END
$probe$;
