BEGIN READ ONLY;
DO $probe$
DECLARE
  resolver constant regprocedure := 'public.resolve_platform_v2_lexical_targets(uuid,boolean,jsonb)'::regprocedure;
  reader regprocedure;
  definition text;
  group_lookup boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = resolver AND prosecdef AND provolatile = 's')
     OR NOT has_function_privilege('service_role', resolver, 'EXECUTE')
     OR has_function_privilege('anon', resolver, 'EXECUTE')
     OR has_function_privilege('authenticated', resolver, 'EXECUTE')
     OR has_function_privilege('authenticator', resolver, 'EXECUTE')
     OR has_function_privilege('supabase_auth_admin', resolver, 'EXECUTE') THEN
    RAISE EXCEPTION 'lexical target resolver grants';
  END IF;

  FOR reader, group_lookup IN VALUES
    ('private.lookup_platform_v2_entries_base_v1(uuid,boolean,text,text,text,integer,integer)'::regprocedure, true),
    ('private.lookup_platform_v2_library_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure, true),
    ('private.lookup_platform_v2_library_filtered_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure, true),
    ('private.lookup_platform_v2_library_material_filtered_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure, true),
    ('private.search_dictionary_headwords_group_v1(uuid,boolean,text,text,uuid[],integer,text)'::regprocedure, false),
    ('private.search_library_headwords_v1(uuid,boolean,text,text,uuid[],integer,text,jsonb)'::regprocedure, false)
  LOOP
    definition := pg_get_functiondef(reader);
    IF position('NOT EXISTS (SELECT 1 FROM headword_candidates)' IN definition) <> 0
       OR (group_lookup AND position('direct_match.entry_id = entry.id' IN definition) = 0) THEN
      RAISE EXCEPTION 'lexical match candidate contract for %', reader;
    END IF;
  END LOOP;
END;
$probe$;
COMMIT;
