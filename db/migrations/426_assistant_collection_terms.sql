BEGIN;

-- Exact collection previews search all Library sources enabled for this learner.
-- Run the existing authorization projection once for the whole group of terms.
CREATE FUNCTION public.assistant_collection_terms_v1(p_user uuid, p_language text, p_terms text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  prefs jsonb;
  selection jsonb;
  result jsonb;
BEGIN
  IF p_user IS NULL OR p_language IS NULL OR length(p_language) NOT BETWEEN 1 AND 35
    OR array_ndims(p_terms) IS DISTINCT FROM 1 OR cardinality(p_terms) NOT BETWEEN 1 AND 20
    OR EXISTS (SELECT FROM unnest(p_terms) t WHERE t IS NULL OR length(btrim(t)) NOT BETWEEN 1 AND 100) THEN
    RAISE EXCEPTION 'invalid_collection_terms' USING ERRCODE='22023';
  END IF;
  IF NOT private.dictionary_search_index_ready_v1() THEN
    RAISE EXCEPTION 'search_index_not_ready';
  END IF;
  SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id=p_user;
  selection := jsonb_build_object('dictionaryIds', NULL, 'materialSelection', jsonb_build_object(
    'disabledDictionaryIds', coalesce(prefs->'disabledDictionaryIds','[]'::jsonb),
    'allowedLanguageCodes', CASE WHEN coalesce(prefs->'learningLanguages','[]'::jsonb)='[]'::jsonb
      OR prefs->'learningLanguages' @> jsonb_build_array(jsonb_build_object('code',p_language,'paused',false))
      THEN jsonb_build_array(p_language) ELSE '[]'::jsonb END));

  WITH terms AS MATERIALIZED (
    SELECT term, ord, public.normalize_dictionary_search_text(term) AS literal,
      public.normalize_dictionary_search_text_unaccent(term) AS folded
    FROM unnest(p_terms) WITH ORDINALITY t(term, ord)
  ), authorized AS MATERIALIZED (
    SELECT entry_id FROM private.library_category_entry_ids_v1(p_user,selection)
  ), ranked AS (
    SELECT t.ord, s.entry_id, s.dictionary_id, d.name, s.headword, s.summary_definition,
      row_number() OVER (PARTITION BY t.ord ORDER BY
        CASE WHEN s.headword=t.term THEN 0 WHEN s.normalized_headword=t.literal THEN 1 ELSE 2 END,
        s.normalized_headword, s.meaning_id, s.entry_id) AS rank
    FROM terms t JOIN public.dictionary_search_documents s
      ON s.language_code=p_language AND s.normalized_headword_unaccent=t.folded
    JOIN authorized a ON a.entry_id=s.entry_id
    JOIN public.dictionaries d ON d.id=s.dictionary_id
  ), hits AS (
    SELECT ord, jsonb_agg(jsonb_build_object('entryId',entry_id,'dictionaryId',dictionary_id,
      'dictionary',name,'word',headword,'definition',left(btrim(summary_definition),400)) ORDER BY rank) candidates
    FROM ranked WHERE rank<=30 AND length(summary_definition) BETWEEN 1 AND 8000
      AND btrim(summary_definition) <> '' AND length(name) BETWEEN 1 AND 300 AND btrim(name) <> ''
      AND length(headword) <= 300 GROUP BY ord
  )
  SELECT jsonb_agg(jsonb_build_object('term',t.term,'candidates',coalesce(h.candidates,'[]'::jsonb)) ORDER BY t.ord)
  INTO result FROM terms t LEFT JOIN hits h USING (ord);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.assistant_collection_terms_v1(uuid,text,text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.assistant_collection_terms_v1(uuid,text,text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
