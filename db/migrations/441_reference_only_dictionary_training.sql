BEGIN;

-- Editorial restriction for source meanings. Only the JSON boolean true opts
-- a meaning out. Legacy and independently authored personal entries keep
-- their existing training behavior.
CREATE FUNCTION private.dictionary_entry_reference_only_v1(p_management_kind text, p_raw jsonb)
RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT COALESCE(p_management_kind = 'source' AND p_raw #> '{lexical_v1,reference_only}' = 'true'::jsonb, false)
$$;
REVOKE ALL ON FUNCTION private.dictionary_entry_reference_only_v1(text,jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Queue queries can subtract the small set of restricted IDs without
-- evaluating raw JSON for every meaning and direction in a training scope.
CREATE INDEX word_entries_reference_only_training_idx ON public.word_entries (id)
  WHERE private.dictionary_entry_reference_only_v1(management_kind, raw);

CREATE OR REPLACE FUNCTION private.entry_access_v1(p_user_id uuid, p_entry_id uuid, p_mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $$
  WITH entitlement AS MATERIALIZED (
    SELECT CASE WHEN p_mode IN ('train','train-read') THEN private.free_training_collections_v2(p_user_id) END AS collection
  )
  SELECT EXISTS(
    SELECT 1 FROM private.active_word_entries entry
    LEFT JOIN public.dictionaries dictionary ON dictionary.id = entry.dictionary_id
    CROSS JOIN entitlement
    WHERE entry.id = p_entry_id AND (p_mode IN ('browse','train') OR p_mode IN ('collection','train-read'))
      AND NOT (p_mode='train' AND private.dictionary_entry_reference_only_v1(entry.management_kind, entry.raw))
      AND (entitlement.collection IS NULL OR EXISTS (
        SELECT 1 FROM private.free_training_entries_v2(p_user_id, entitlement.collection, p_entry_id)
      ))
      AND CASE
        WHEN entry.dictionary_id IS NULL THEN true
        WHEN dictionary.kind = 'user' THEN dictionary.owner_user_id = p_user_id
          OR private.can_read_shared_author_entry_v1(p_user_id, entry.id)
        WHEN p_mode = 'browse' THEN public.can_browse_dictionary(p_user_id, entry.dictionary_id)
        WHEN p_mode IN ('train','train-read','collection') THEN public.can_access_dictionary(p_user_id, entry.dictionary_id, 'read')
        ELSE false
      END
  )
$$;

-- Shared queues own both scheduling and availability. Exclude before
-- vocabulary selection and when sequencing introductions of sibling senses.
DO $ordinary$
DECLARE
  routine regprocedure;
  definition text;
  marker text;
  replacement text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(routine);
    FOR marker, replacement IN VALUES
      ('unrestricted_material AS NOT MATERIALIZED (',
       'reference_only_ids AS MATERIALIZED (
          SELECT id FROM public.word_entries
          WHERE private.dictionary_entry_reference_only_v1(management_kind, raw)
        ), unrestricted_material AS NOT MATERIALIZED ('),
      ('WHERE (SELECT collection FROM free_plan) IS NULL',
       'WHERE (SELECT collection FROM free_plan) IS NULL
          AND material.id NOT IN (SELECT id FROM reference_only_ids)'),
      ('WHERE (SELECT collection FROM free_plan) IS NOT NULL',
       'WHERE (SELECT collection FROM free_plan) IS NOT NULL
          AND material.id NOT IN (SELECT id FROM reference_only_ids)'),
      ('WHERE binding.word_entry_id NOT IN (',
       'WHERE binding.word_entry_id NOT IN (SELECT id FROM reference_only_ids)
         AND binding.word_entry_id NOT IN (')
    LOOP
      IF cardinality(string_to_array(definition, marker)) <> 2 THEN
        RAISE EXCEPTION 'Unexpected reference-only scheduler marker in %: %', routine, marker;
      END IF;
      definition := replace(definition, marker, replacement);
    END LOOP;
    EXECUTE definition;
  END LOOP;
END
$ordinary$;

-- The scoped idiom and translation queues both draw from extra source
-- entries. Legacy unscoped queues already require entry_access_v1('train').
-- Existing display permits must observe the policy if the source is revised
-- during a session. Training history keeps its read access, and independent
-- copies still use the original entitlement check for editorial materials.
DO $paths$
DECLARE
  routine regprocedure;
  definition text;
  marker text;
  replacement text;
  expected_count integer;
BEGIN
  FOR routine, marker, replacement, expected_count IN VALUES
    ('private.training_extra_source_entries_v1(uuid,uuid,text,jsonb)'::regprocedure,
     'pointer_ids AS MATERIALIZED (
    SELECT id FROM public.word_entries WHERE private.is_pointer_only_dictionary_entry_v1(raw)',
     'non_practice_ids AS MATERIALIZED (
    SELECT id FROM public.word_entries WHERE private.is_pointer_only_dictionary_entry_v1(raw)
    UNION ALL
    SELECT id FROM public.word_entries WHERE private.dictionary_entry_reference_only_v1(management_kind, raw)', 1),
    ('private.training_extra_source_entries_v1(uuid,uuid,text,jsonb)'::regprocedure,
     'NOT IN (SELECT id FROM pointer_ids)', 'NOT IN (SELECT id FROM non_practice_ids)', 1),
    ('private.training_idiom_source_nodes_v1(uuid,text,uuid,text,jsonb)'::regprocedure,
     'AND (entry.dictionary_id IS NULL OR (readable.id IS NOT NULL',
     'AND NOT private.dictionary_entry_reference_only_v1(entry.management_kind, entry.raw)
               AND (entry.dictionary_id IS NULL OR (readable.id IS NOT NULL', 2),
    ('private.training_translation_source_nodes_v1(uuid,uuid,text,jsonb)'::regprocedure,
     'ON entry.id = learned.entry_id
      LEFT JOIN',
     'ON entry.id = learned.entry_id
       AND NOT private.dictionary_entry_reference_only_v1(entry.management_kind, entry.raw)
      LEFT JOIN', 1),
    ('public.training_source_keys_v1(text)'::regprocedure,
     'AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)',
     'AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
    AND NOT private.dictionary_entry_reference_only_v1(e.management_kind, e.raw)', 1),
    ('private.training_collection_catalog_cohort_v1(uuid,text,text,uuid,text,integer,uuid[])'::regprocedure,
     'JOIN private.active_word_entries entry ON entry.id=item.word_id',
     'JOIN private.active_word_entries entry ON entry.id=item.word_id
    AND NOT private.dictionary_entry_reference_only_v1(entry.management_kind, entry.raw)', 1),
    ('private.training_collection_catalog_cohort_v2(uuid,text,text,uuid,text,integer,uuid[],text)'::regprocedure,
     'JOIN private.active_word_entries entry ON entry.id=item.word_id',
     'JOIN private.active_word_entries entry ON entry.id=item.word_id
    AND NOT private.dictionary_entry_reference_only_v1(entry.management_kind, entry.raw)', 1),
    ('private.current_training_permit_binding_valid_v1(private.training_current_card_permits)'::regprocedure,
     'AND entry.content_version=p.content_version',
     'AND entry.content_version=p.content_version
        AND NOT private.dictionary_entry_reference_only_v1(entry.management_kind, entry.raw)', 1),
    ('public.record_card_view(uuid,uuid,text)'::regprocedure,
     'WHERE id = p_entry_id;',
     'WHERE id = p_entry_id AND NOT private.dictionary_entry_reference_only_v1(management_kind, raw);', 1),
    ('private.training_history_entry_access_v1(uuid,uuid)'::regprocedure,
     'private.entry_access_v1(p_user,w.id,''train'')',
     'private.entry_access_v1(p_user,w.id,''train-read'')', 1),
    ('public.get_recent_training_activity_v2(integer)'::regprocedure,
     'private.entry_access_v1(v_user,bind.word_entry_id,''train'')',
     'private.entry_access_v1(v_user,bind.word_entry_id,''train-read'')', 1),
    ('private.commit_independent_copy_snapshot_v1(uuid,uuid,uuid,text,uuid,boolean,jsonb)'::regprocedure,
     'private.entry_access_v1(principal, p_source_entry_id, ''train'')',
     'private.entry_access_v1(principal, p_source_entry_id, ''train-read'')', 1),
    ('private.copy_legacy_owned_entry_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
     'private.entry_access_v1(p_user_id, p_source_entry_id, ''train'')',
     'private.entry_access_v1(p_user_id, p_source_entry_id, ''train-read'')', 1)
  LOOP
    definition := pg_get_functiondef(routine);
    IF cardinality(string_to_array(definition, marker)) <> expected_count + 1 THEN
      RAISE EXCEPTION 'Unexpected reference-only training marker in %: %', routine, marker;
    END IF;
    EXECUTE replace(definition, marker, replacement);
  END LOOP;
END
$paths$;

COMMIT;
