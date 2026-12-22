BEGIN;

-- Resolve the learner's Library scope once. Only the intersection with the
-- game's meaning IDs crosses the wire, even for an unfiltered dictionary.
CREATE OR REPLACE FUNCTION public.word_games_scope_v1(
  p_candidates uuid[], p_groups uuid[], p_all boolean, p_query text,
  p_dictionaries uuid[], p_filters jsonb, p_material jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  learner uuid := auth.uid();
  prefs jsonb;
  selection jsonb;
  page jsonb;
  result jsonb;
BEGIN
  IF learner IS NULL OR NOT coalesce(private.api_session_allowed_v1(true), false)
    OR NOT coalesce(private.admission_allowed(learner), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_all IS NULL OR p_groups IS NULL OR cardinality(p_groups) > 200
    OR (NOT p_all AND cardinality(p_groups) = 0)
    OR cardinality(p_groups) <> (SELECT count(DISTINCT id) FROM unnest(p_groups) id)
    OR p_candidates IS NULL OR cardinality(p_candidates) > 8192
    OR p_query IS NULL OR length(p_query) > 200 OR cardinality(p_dictionaries) > 100
    OR p_filters IS NULL OR jsonb_typeof(p_filters) <> 'object'
    OR p_filters - ARRAY['parts','article','sort','vocabulary'] <> '{}'::jsonb
    OR (p_material IS NOT NULL AND (p_dictionaries IS NOT NULL
      OR coalesce(p_material->>'kind','') NOT IN ('collection','label')
      OR (p_material->>'id')::uuid IS NULL
      OR (p_material->>'kind' = 'collection' AND coalesce(p_material->>'collectionType','') NOT IN ('user','curated')))) THEN
    RAISE EXCEPTION 'invalid_game_selection' USING ERRCODE = '22023';
  END IF;
  SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id = learner;
  IF coalesce(prefs->'learningLanguages', '[]'::jsonb) <> '[]'::jsonb
    AND NOT (prefs->'learningLanguages' @> '[{"code":"nl","paused":false}]'::jsonb) THEN
    RAISE EXCEPTION 'inactive_language' USING ERRCODE = '42501';
  END IF;
  selection := p_filters || jsonb_build_object('dictionaryIds', p_dictionaries, 'materialSelection',
    jsonb_build_object('schemaVersion', 1, 'allowedLanguageCodes', jsonb_build_array('nl'),
      'disabledDictionaryIds', coalesce(prefs->'disabledDictionaryIds', '[]'::jsonb)));
  IF p_material IS NOT NULL THEN
    selection := selection || jsonb_build_object('material', p_material);
  END IF;

  -- Reuse the ID-only training projection of headword search. It includes
  -- matching siblings from subsequent pages and applies Library permissions.
  IF btrim(p_query) <> '' THEN
    IF NOT private.dictionary_search_index_ready_v1() THEN
      RAISE EXCEPTION 'search_index_not_ready';
    END IF;
    page := private.search_library_headwords_v1(learner, false, p_query, 'nl',
      p_dictionaries, 100, NULL, selection || '{"trainingUnpaged":true}'::jsonb);
    IF page IS NULL OR coalesce((page#>>'{page,hasMore}')::boolean, false)
      OR jsonb_array_length(page->'items') > 100000 THEN
      RAISE EXCEPTION 'incomplete_game_selection';
    END IF;
  END IF;

  WITH hits AS MATERIALIZED (
    SELECT entry_id FROM private.library_category_entry_ids_v1(learner, selection) WHERE page IS NULL
    UNION ALL
    SELECT DISTINCT (item#>>'{entry,id}')::uuid FROM jsonb_array_elements(page->'items') item
    WHERE page IS NOT NULL
  ), members AS (
    SELECT b.word_entry_id, g.id FROM private.source_entry_bindings b
    JOIN private.article_members_v1 g ON g.management_kind = 'source' AND g.dictionary_id = b.dictionary_id
      AND g.identity_scheme_version = b.identity_scheme_version AND g.source_group_key = b.source_group_key
    WHERE b.binding_state = 'active'
    UNION ALL SELECT singleton_entry_id, id FROM private.article_members_v1 WHERE management_kind = 'user'
  ), scoped AS MATERIALIZED (
    SELECT m.id AS gid, h.entry_id, p_all <> (m.id = ANY(p_groups)) AS selected
    FROM hits h JOIN members m ON m.word_entry_id = h.entry_id
    JOIN private.active_word_entries e ON e.id = h.entry_id AND e.language_code = 'nl'
  ), playable AS (
    SELECT DISTINCT s.entry_id FROM scoped s JOIN unnest(p_candidates) c(id) ON c.id = s.entry_id
    WHERE s.selected AND s.entry_id NOT IN (SELECT id FROM public.word_entries WHERE private.is_pointer_only_dictionary_entry_v1(raw))
      AND s.entry_id NOT IN (SELECT id FROM public.word_entries WHERE private.dictionary_entry_reference_only_v1(management_kind,raw))
  )
  SELECT jsonb_build_object('total', count(DISTINCT gid),
    'articleCount', count(DISTINCT gid) FILTER (WHERE selected),
    'meaningCount', count(*) FILTER (WHERE selected),
    'entryIds', coalesce((SELECT jsonb_agg(entry_id) FROM playable), '[]'::jsonb))
  INTO result FROM scoped;
  IF (result->>'articleCount')::int <> (CASE WHEN p_all THEN (result->>'total')::int - cardinality(p_groups)
    ELSE cardinality(p_groups) END) THEN
    RAISE EXCEPTION 'selection_changed' USING ERRCODE = '40001';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.word_games_scope_v1(uuid[], uuid[], boolean, text, uuid[], jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.word_games_scope_v1(uuid[], uuid[], boolean, text, uuid[], jsonb, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
