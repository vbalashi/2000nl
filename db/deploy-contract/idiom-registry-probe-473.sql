DO $idioms$
DECLARE
  target regclass := 'private.active_standalone_idioms_v1'::regclass;
BEGIN
  IF pg_get_viewdef(target) NOT LIKE '%LATERAL%OFFSET 0%'
     OR EXISTS (
       SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator','supabase_auth_admin']) AS roles(name)
       WHERE has_table_privilege(roles.name, target, 'SELECT')
     ) THEN
    RAISE EXCEPTION 'unexpected_standalone_idiom_lookup';
  END IF;
  PERFORM node_id, entry_id, source_entry_key, manifest_checksum,
          definition_fingerprint, classification_revision
  FROM private.active_standalone_idioms_v1 LIMIT 0;
END $idioms$;
