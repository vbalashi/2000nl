BEGIN;

-- Membership uses the existing dictionary and shared-entry permissions.
-- The Free material limit applies when a meaning is used in training.
CREATE OR REPLACE FUNCTION private.entry_access_v1(p_user_id uuid, p_entry_id uuid, p_mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $$
  WITH entitlement AS MATERIALIZED (
    SELECT CASE WHEN p_mode = 'train' THEN private.free_training_collection_v1(p_user_id) END AS collection
  )
  SELECT EXISTS(
    SELECT 1 FROM private.active_word_entries entry
    LEFT JOIN public.dictionaries dictionary ON dictionary.id = entry.dictionary_id
    CROSS JOIN entitlement
    WHERE entry.id = p_entry_id AND (p_mode IN ('browse','train') OR p_mode='collection')
      AND (entitlement.collection IS NULL OR EXISTS (
        SELECT 1 FROM private.free_training_entries_v1(p_user_id, entitlement.collection, p_entry_id)
      ))
      AND CASE
        WHEN entry.dictionary_id IS NULL THEN true
        WHEN dictionary.kind = 'user' THEN dictionary.owner_user_id = p_user_id
          OR private.can_read_shared_author_entry_v1(p_user_id, entry.id)
        WHEN p_mode = 'browse' THEN public.can_browse_dictionary(p_user_id, entry.dictionary_id)
        WHEN p_mode='train' OR p_mode='collection' THEN public.can_access_dictionary(p_user_id, entry.dictionary_id, 'read')
        ELSE false
      END
  )
$$;

DO $membership$
DECLARE
  routine regprocedure;
  args text;
  definition text;
  old_call text;
BEGIN
  FOR routine, args IN VALUES
    ('private.add_entry_to_user_list_core_v1(uuid,uuid,uuid)'::regprocedure, 'p_user_id,p_entry_id'),
    ('public.confirm_words_bulk_collection_v1(uuid)'::regprocedure, 'principal,entry_row.id'),
    ('public.get_user_list_memberships_for_entries(uuid,uuid[])'::regprocedure, 'p_user_id,entry.id'),
    ('public.get_word_list_summary(uuid,uuid,text)'::regprocedure, 'p_user_id,entry.id')
  LOOP
    definition := pg_get_functiondef(routine);
    old_call := format('private.entry_access_v1(%s,''train'')', args);
    IF cardinality(string_to_array(definition, old_call)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected collection authority in %', routine;
    END IF;
    EXECUTE replace(definition, old_call, format('private.entry_access_v1(%s,''collection'')', args));
  END LOOP;
END
$membership$;

COMMIT;
