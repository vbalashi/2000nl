DO $$
DECLARE
  mutation regprocedure := 'public.admin_update_dictionary_metadata_v1(uuid,jsonb,jsonb,uuid,uuid,inet,text)'::regprocedure;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.dictionaries'::regclass
      AND attname = 'admin_visibility' AND attnotnull AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'DB431 dictionary metadata visibility is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.dictionaries'::regclass AND tgenabled IN ('O', 'A')
      AND tgname = 'z_initialize_dictionary_admin_visibility'
  ) THEN
    RAISE EXCEPTION 'DB431 dictionary insert compatibility trigger is missing';
  END IF;
  IF has_function_privilege('anon', mutation, 'EXECUTE')
    OR has_function_privilege('authenticated', mutation, 'EXECUTE')
    OR NOT has_function_privilege('service_role', mutation, 'EXECUTE') THEN
    RAISE EXCEPTION 'DB431 dictionary metadata mutation grants are invalid';
  END IF;
END $$;
