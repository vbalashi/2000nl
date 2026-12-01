BEGIN;

-- Called by the assistant server after authentication. Library scope follows
-- account preferences; a model never supplies the principal or the selection.
CREATE FUNCTION public.assistant_unpractised_v1(p_user_id uuid, p_language text, p_dictionary_ids uuid[], p_filters jsonb, p_material jsonb)
RETURNS TABLE("entryId" uuid, "dictionaryId" uuid, dictionary text, word text, definition text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH preferences AS (
    SELECT (SELECT material_preferences FROM public.user_settings WHERE user_id = p_user_id) AS value
  ), scope AS (
    SELECT p_filters || jsonb_build_object('dictionaryIds', p_dictionary_ids, 'materialSelection',
      jsonb_build_object('disabledDictionaryIds', coalesce(value->'disabledDictionaryIds', '[]'),
        'allowedLanguageCodes', CASE WHEN jsonb_array_length(value->'learningLanguages') > 0 THEN
          (SELECT coalesce(jsonb_agg(lang->'code'), '[]') FROM jsonb_array_elements(value->'learningLanguages') lang
           WHERE lang->'paused' = 'false') ELSE 'null'::jsonb END))
      || CASE WHEN p_material IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('material', p_material) END AS selection
    FROM preferences
  )
  SELECT e.id, d.id, d.name, e.headword,
    coalesce(doc.summary_definition, e.raw->>'definition', e.raw#>>'{meanings,0,definition}', '')
  FROM scope CROSS JOIN LATERAL private.library_category_entry_ids_v1(p_user_id, scope.selection) member
  JOIN private.active_word_entries e ON e.id = member.entry_id
  JOIN public.dictionaries d ON d.id = e.dictionary_id
  LEFT JOIN public.dictionary_search_documents doc ON doc.entry_id = e.id
  WHERE e.language_code = p_language
    AND NOT EXISTS (SELECT 1 FROM public.user_review_log r WHERE r.user_id = p_user_id AND r.word_id = e.id AND r.grade BETWEEN 1 AND 4)
    AND NOT EXISTS (
      SELECT 1 FROM private.platform_v2_training_exercise_targets t
      JOIN public.user_training_exercise_action_events a ON a.target_id = t.id
      WHERE t.entry_id = e.id AND a.user_id = p_user_id AND a.action = 'review-exercise'
        AND a.result IN ('fail','hard','success','easy'))
  ORDER BY e.headword, e.meaning_id, e.id
  LIMIT 10;
$$;
REVOKE ALL ON FUNCTION public.assistant_unpractised_v1(uuid,text,uuid[],jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_unpractised_v1(uuid,text,uuid[],jsonb,jsonb) TO service_role;
COMMIT;
