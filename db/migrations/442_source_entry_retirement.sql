BEGIN;

CREATE OR REPLACE VIEW private.active_word_entries WITH (security_invoker = true) AS
SELECT id, dictionary_id, language_code, headword, meaning_id, part_of_speech,
       gender, is_nt2_2000, source_rank, raw, created_at, management_kind,
       source_lifecycle, normalized_pos_status, archived_at, content_version
FROM public.word_entries
WHERE archived_at IS NULL
  AND (management_kind <> 'source' OR source_lifecycle = 'active');

ALTER POLICY word_entries_archive_read_fence ON public.word_entries
USING (archived_at IS NULL AND (management_kind <> 'source' OR source_lifecycle = 'active'));

-- A dictionary refresh reads forms once per sense for the search projection.
CREATE INDEX word_forms_word_entry_idx ON public.word_forms (word_id);

-- A retired entry is no longer trainable or browsable, but its learner-owned
-- history uses the same content and entitlement boundary as archived entries.
CREATE OR REPLACE FUNCTION private.training_history_entry_access_v1(p_user uuid, p_entry uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.word_entries entry
    LEFT JOIN public.dictionaries dictionary ON dictionary.id = entry.dictionary_id
    WHERE entry.id = p_entry AND p_user IS NOT NULL AND CASE
      WHEN entry.archived_at IS NULL
        AND (entry.management_kind <> 'source' OR entry.source_lifecycle = 'active') THEN
        (entry.management_kind <> 'user' OR entry.dictionary_id IS NOT NULL)
        AND private.entry_access_v1(p_user, entry.id, 'train-read')
      WHEN entry.management_kind = 'user' THEN
        dictionary.kind = 'user' AND dictionary.owner_user_id = p_user
      WHEN entry.management_kind = 'source' THEN
        entry.dictionary_id IS NULL OR public.can_access_dictionary(p_user, entry.dictionary_id, 'read')
      ELSE false END
  )
$$;

DO $retirement$
DECLARE
  routine regprocedure;
  definition text;
  marker text;
  replacement text;
  expected_count integer;
BEGIN
  FOR routine, marker, replacement, expected_count IN VALUES
    ('private.current_training_permit_binding_valid_v1(private.training_current_card_permits)'::regprocedure,
     'AND entry.content_version=p.content_version',
     'AND entry.content_version=p.content_version
        AND (entry.management_kind <> ''source'' OR entry.source_lifecycle = ''active'')', 1),
    ('public.get_recent_training_activity_v1(integer)'::regprocedure,
     'w.archived_at IS NULL',
     'w.archived_at IS NULL AND (w.management_kind <> ''source'' OR w.source_lifecycle = ''active'')', 1),
    ('public.get_recent_training_activity_v2(integer)'::regprocedure,
     'w.archived_at IS NULL',
     'w.archived_at IS NULL AND (w.management_kind <> ''source'' OR w.source_lifecycle = ''active'')', 2)
  LOOP
    definition := pg_get_functiondef(routine);
    IF cardinality(string_to_array(definition, marker)) <> expected_count + 1 THEN
      RAISE EXCEPTION 'Unexpected source retirement marker in %: %', routine, marker;
    END IF;
    EXECUTE replace(definition, marker, replacement);
  END LOOP;
END;
$retirement$;

ALTER FUNCTION public.refresh_dictionary_search_document(uuid, integer)
  RENAME TO refresh_dictionary_search_document_base_v1;
ALTER FUNCTION public.refresh_dictionary_search_document_base_v1(uuid, integer)
  SET SCHEMA private;

REVOKE ALL ON FUNCTION private.refresh_dictionary_search_document_base_v1(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE FUNCTION public.refresh_dictionary_search_document(p_entry_id uuid, p_extraction_version integer DEFAULT 2)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_inactive boolean;
  v_explicit_forms boolean;
BEGIN
  IF p_entry_id IS NULL THEN
    RETURN;
  END IF;

  SELECT entry.archived_at IS NOT NULL
         OR (entry.management_kind = 'source' AND entry.source_lifecycle = 'retired'),
         entry.management_kind = 'source'
         AND jsonb_typeof(entry.raw #> '{lexical_v1,search_forms}') = 'array'
    INTO v_inactive, v_explicit_forms
    FROM public.word_entries entry
   WHERE entry.id = p_entry_id;
  IF NOT FOUND OR v_inactive THEN
    DELETE FROM public.dictionary_search_documents WHERE entry_id = p_entry_id;
    RETURN;
  END IF;

  PERFORM private.refresh_dictionary_search_document_base_v1(p_entry_id, p_extraction_version);

  -- Explicit forms already enter through word_forms. Raw display aliases and
  -- provider metadata must not turn into additional lookup targets.
  IF v_explicit_forms THEN
    DELETE FROM public.dictionary_search_fields
     WHERE entry_id = p_entry_id
       AND (field_group = 'alternate-headword' OR field_kind = 'headword-raw');
    IF FOUND THEN
      UPDATE public.dictionary_search_documents document
         SET search_tsv = COALESCE((
           SELECT to_tsvector('simple', string_agg(field.normalized_text_unaccent, ' '
             ORDER BY field.field_weight DESC, field.meaning_ordinal, field.item_ordinal, field.source_path))
             FROM public.dictionary_search_fields field
            WHERE field.entry_id = p_entry_id
         ), ''::tsvector)
       WHERE document.entry_id = p_entry_id;
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_dictionary_search_document(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.refresh_dictionary_search_document(uuid, integer)
  TO service_role;

CREATE FUNCTION private.retire_bound_source_entries_v1(
  p_dictionary_id uuid,
  p_scheme text,
  p_run_id uuid,
  p_manifest_checksum text,
  p_decisions jsonb
)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_ids uuid[];
  v_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM private.dictionary_import_runs run
     WHERE run.id = p_run_id AND run.dictionary_id = p_dictionary_id
       AND run.identity_scheme_version = p_scheme
       AND run.manifest_checksum = p_manifest_checksum
       AND run.status = 'running'
  ) THEN
    RAISE EXCEPTION 'source_retirement_import_run_not_found';
  END IF;

  WITH retired AS (
    UPDATE private.source_entry_bindings binding
       SET binding_state = 'retired',
           last_seen_run_id = p_run_id,
           manifest_checksum = p_manifest_checksum,
           reconciliation_decision = jsonb_build_object(
             'action', 'retire', 'method', 'approved-source-refresh',
             'reason', decision.value),
           updated_at = now()
      FROM jsonb_each_text(p_decisions) decision
     WHERE binding.dictionary_id = p_dictionary_id
       AND binding.identity_scheme_version = p_scheme
       AND binding.source_entry_key = decision.key
       AND binding.binding_state = 'active'
    RETURNING binding.word_entry_id
  )
  SELECT COALESCE(array_agg(word_entry_id), ARRAY[]::uuid[]) INTO v_ids FROM retired;

  IF cardinality(v_ids) <> (SELECT count(*) FROM jsonb_object_keys(p_decisions)) THEN
    RAISE EXCEPTION 'source_retirement_binding_coverage_mismatch';
  END IF;

  UPDATE public.word_entries
     SET source_lifecycle = 'retired'
   WHERE id = ANY(v_ids) AND dictionary_id = p_dictionary_id
     AND management_kind = 'source' AND source_lifecycle = 'active';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'source_retirement_entry_coverage_mismatch';
  END IF;

  UPDATE private.platform_v2_content_nodes
     SET binding_state = 'retired', last_source_revision = p_manifest_checksum,
         reconciliation_decision = jsonb_build_object('decision', 'retire-source-entry'),
         updated_at = now()
   WHERE entry_id = ANY(v_ids) AND binding_state = 'active';

  DELETE FROM public.word_forms WHERE word_id = ANY(v_ids);
  DELETE FROM public.dictionary_search_documents WHERE entry_id = ANY(v_ids);
  DELETE FROM private.default_training_scope_entries_v1 WHERE entry_id = ANY(v_ids);
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION private.retire_bound_source_entries_v1(uuid, text, uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

COMMIT;
