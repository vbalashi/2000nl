BEGIN;

-- A compact first-party picker. Reuse the Library's authorization for active,
-- shared and personal entries, without fetching full articles or examples.
CREATE OR REPLACE FUNCTION public.word_games_library_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  learner uuid := auth.uid();
  prefs jsonb;
  selection jsonb;
  result jsonb;
BEGIN
  IF learner IS NULL OR NOT coalesce(private.api_session_allowed_v1(true), false)
    OR NOT coalesce(private.admission_allowed(learner), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id = learner;
  IF coalesce(prefs->'learningLanguages', '[]'::jsonb) <> '[]'::jsonb
    AND NOT (prefs->'learningLanguages' @> '[{"code":"nl","paused":false}]'::jsonb) THEN
    RETURN '[]'::jsonb;
  END IF;
  selection := jsonb_build_object('dictionaryIds', NULL, 'materialSelection',
    jsonb_build_object('schemaVersion', 1, 'allowedLanguageCodes', jsonb_build_array('nl'),
      'disabledDictionaryIds', coalesce(prefs->'disabledDictionaryIds', '[]'::jsonb)));
  -- Resolve group identities in bulk and use the two partial indexes for exclusions.
  WITH groups AS MATERIALIZED (
    SELECT b.word_entry_id, g.id FROM private.source_entry_bindings b
    JOIN private.platform_v2_headword_groups g ON g.management_kind = 'source' AND g.dictionary_id = b.dictionary_id
      AND g.identity_scheme_version = b.identity_scheme_version AND g.source_group_key = b.source_group_key
    WHERE b.binding_state = 'active'
    UNION ALL SELECT singleton_entry_id, id FROM private.platform_v2_headword_groups WHERE management_kind='user'
  ), visible AS MATERIALIZED (
    SELECT e.id, e.headword, e.part_of_speech, e.gender, e.meaning_id,
      g.id AS gid
    FROM private.library_category_entry_ids_v1(learner, selection) a
    JOIN private.active_word_entries e ON e.id = a.entry_id
    JOIN groups g ON g.word_entry_id = e.id
    WHERE e.language_code = 'nl' AND e.id NOT IN (SELECT id FROM public.word_entries WHERE private.is_pointer_only_dictionary_entry_v1(raw))
      AND e.id NOT IN (SELECT id FROM public.word_entries WHERE private.dictionary_entry_reference_only_v1(management_kind,raw))
  ), articles AS (
    SELECT gid, min(headword) AS word, array_agg(id ORDER BY meaning_id, id) AS ids,
      array_agg(DISTINCT part_of_speech) FILTER (WHERE part_of_speech IS NOT NULL) AS parts,
      CASE WHEN count(gender) = count(*) AND min(gender) = max(gender) THEN min(gender) END AS article
    FROM visible WHERE gid IS NOT NULL GROUP BY gid
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', a.gid, 'word', a.word, 'article', a.article, 'parts', a.parts, 'entryIds', a.ids,
    'translation', left(e.raw#>>'{meanings,0,definition}', 160)
  )) ORDER BY lower(a.word), a.gid), '[]'::jsonb)
  INTO result
  FROM articles a JOIN private.active_word_entries e ON e.id = a.ids[1];
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.word_games_library_v1()
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.word_games_library_v1() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
