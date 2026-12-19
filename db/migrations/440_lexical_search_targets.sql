BEGIN;

-- Preserve the installed readers' scope, filters, ranking and pagination.
-- Replace the whole-query form fallback with a preference on each sense.
DO $search$
DECLARE
  reader regprocedure;
  definition text;
  group_lookup boolean;
  filtered_lookup constant regprocedure :=
    'private.lookup_platform_v2_library_filtered_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure;
  fallback constant text := 'NOT EXISTS (SELECT 1 FROM headword_candidates)';
  original_form_union constant text := $union$
        SELECT * FROM form_candidates
        WHERE NOT EXISTS (SELECT 1 FROM headword_candidates)
$union$;
  sense_form_union constant text := $union$
        SELECT * FROM form_candidates AS form
        WHERE NOT EXISTS (
            SELECT 1 FROM headword_candidates AS headword
            WHERE headword.entry_id = form.entry_id
        )
$union$;
  group_evidence constant text := $evidence$,
            (array_agg(
                resolved_by
                ORDER BY
                    tier_rank,
                    match_rank,
                    dictionary_rank,
                    normalize_dictionary_search_text(headword),
                    entry_id
            ))[1] AS resolved_by,
            (array_agg(
                matched_text
                ORDER BY
                    tier_rank,
                    match_rank,
                    dictionary_rank,
                    normalize_dictionary_search_text(headword),
                    entry_id
            ))[1] AS matched_text$evidence$;
  member_evidence constant text := $evidence$            member.resolved_by,
            member.matched_text,$evidence$;
  member_source constant text := 'ON entry.id = member.entry_id';
  group_match_rank constant text := 'min(match_rank) AS match_rank';
  filtered_page constant text := '''page'', jsonb_build_object(';
BEGIN
  -- Load pg_trgm before replaying the grouped readers' function-local GUC.
  PERFORM public.similarity('', '');
  FOR reader, group_lookup IN VALUES
    ('private.lookup_platform_v2_entries_base_v1(uuid,boolean,text,text,text,integer,integer)'::regprocedure, true),
    ('private.lookup_platform_v2_library_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure, true),
    (filtered_lookup, true),
    ('private.lookup_platform_v2_library_material_filtered_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure, true),
    ('private.search_dictionary_headwords_group_v1(uuid,boolean,text,text,uuid[],integer,text)'::regprocedure, false),
    ('private.search_library_headwords_v1(uuid,boolean,text,text,uuid[],integer,text,jsonb)'::regprocedure, false)
  LOOP
    definition := pg_get_functiondef(reader);
    IF cardinality(string_to_array(definition, fallback)) <> (CASE WHEN group_lookup THEN 5 ELSE 3 END) THEN
      RAISE EXCEPTION 'Unexpected form candidate boundary in %', reader;
    END IF;

    IF group_lookup THEN
      IF cardinality(string_to_array(definition, original_form_union)) <> 2
         OR cardinality(string_to_array(definition, group_evidence)) <> 2
         OR cardinality(string_to_array(definition, member_evidence)) <> 2
         OR cardinality(string_to_array(definition, member_source)) <> 2
         OR cardinality(string_to_array(definition, group_match_rank)) <> 2 THEN
        RAISE EXCEPTION 'Unexpected lookup match evidence boundary in %', reader;
      END IF;
      definition := replace(definition, original_form_union, sense_form_union);
      definition := replace(definition, group_evidence, '');
      definition := replace(definition, member_evidence,
        CASE WHEN reader = filtered_lookup THEN $evidence$            CASE WHEN v_raw_query IS NULL THEN 'exact-headword' ELSE direct_match.resolved_by END AS resolved_by,
            CASE WHEN v_raw_query IS NULL THEN entry.headword ELSE direct_match.matched_text END AS matched_text,$evidence$
        ELSE $evidence$            direct_match.resolved_by,
            direct_match.matched_text,$evidence$ END);
      definition := replace(definition, member_source, member_source || $source$
        LEFT JOIN candidates AS direct_match ON direct_match.entry_id = entry.id$source$);
      -- A form on another sense cannot improve the article's headword rank.
      definition := replace(definition, group_match_rank,
        '(array_agg(match_rank ORDER BY tier_rank, match_rank))[1] AS match_rank');
    END IF;

    -- The grouped searches already deduplicate candidates by entry ID and
    -- expose the winning relation on that entry. Their ordering stays intact.
    definition := regexp_replace(definition,
      'WHERE NOT EXISTS \(SELECT 1 FROM headword_candidates\)\n +AND ', 'WHERE ', 'g');
    definition := regexp_replace(definition,
      '(\n +| )AND NOT EXISTS \(SELECT 1 FROM headword_candidates\)', '', 'g');
    IF position(fallback IN definition) <> 0 THEN
      RAISE EXCEPTION 'Unexpected remaining form fallback in %', reader;
    END IF;

    IF reader IN (filtered_lookup,
      'private.lookup_platform_v2_library_material_filtered_entries_base_v1(uuid,boolean,text,text,text,integer,integer,jsonb)'::regprocedure) THEN
      -- Select the cursor from the same ordering used to select the page.
      IF cardinality(string_to_array(definition, $order$sort_headword DESC,
                headword_group_id DESC$order$)) <> 2 THEN
        RAISE EXCEPTION 'Unexpected filtered lookup cursor order in %', reader;
      END IF;
      definition := replace(definition, $order$sort_headword DESC,
                headword_group_id DESC$order$, $order$sort_headword DESC,
                pos_order DESC,
                headword_group_id DESC$order$);
    END IF;

    IF reader = filtered_lookup THEN
      IF cardinality(string_to_array(definition, filtered_page)) <> 2 THEN
        RAISE EXCEPTION 'Unexpected filtered lookup page in %', reader;
      END IF;
      definition := replace(definition, filtered_page, $page$'page',
            CASE WHEN v_raw_query IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
                'matchingEntryIds', (
                    SELECT COALESCE(jsonb_agg(item->'id'), '[]'::jsonb)
                    FROM jsonb_array_elements(v_items) AS item
                    WHERE item ? 'search_match_group'
                )
            ) END || jsonb_build_object($page$);
    END IF;
    EXECUTE definition;
  END LOOP;
END;
$search$;

-- Resolve a lexical link by its editorial sense key inside the visible
-- source entry's dictionary and identity scheme. Article and unit links use
-- the anchor sense key supplied with the publication.
CREATE FUNCTION public.resolve_platform_v2_lexical_targets(
  p_user_id uuid,
  p_catalog boolean,
  p_targets jsonb
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $resolver$
BEGIN
  IF p_catalog IS DISTINCT FROM (p_user_id IS NULL) THEN
    RAISE EXCEPTION 'platform_v2_invalid_principal';
  END IF;
  IF jsonb_typeof(p_targets) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_lexical_targets' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_targets) > 100 THEN
    RAISE EXCEPTION 'invalid_lexical_targets' USING ERRCODE = '22023';
  END IF;

  RETURN (
    WITH requests AS (
      SELECT DISTINCT request."sourceEntryId" AS source_id, request."targetSourceEntryKey" AS target_key
      FROM jsonb_to_recordset(p_targets) AS request("sourceEntryId" uuid, "targetSourceEntryKey" text)
      WHERE length(request."targetSourceEntryKey") BETWEEN 1 AND 400
    ), visible_sources AS MATERIALIZED (
      SELECT request.source_id, request.target_key, binding.dictionary_id, binding.identity_scheme_version
      FROM requests AS request
      JOIN private.active_word_entries AS source ON source.id = request.source_id
      JOIN private.source_entry_bindings AS binding
        ON binding.word_entry_id = source.id AND binding.dictionary_id = source.dictionary_id
        AND binding.binding_state = 'active'
      JOIN public.dictionaries AS dictionary ON dictionary.id = source.dictionary_id
      WHERE CASE WHEN p_catalog THEN dictionary.kind <> 'user' AND dictionary.visibility IN ('system', 'public')
        ELSE private.entry_access_v1(p_user_id, source.id, 'browse') END
    ), resolved AS (
      SELECT source.source_id, source.target_key, entry.id AS target_id, article.id AS group_id
      FROM visible_sources AS source
      JOIN private.source_entry_bindings AS binding
        ON binding.dictionary_id = source.dictionary_id
        AND binding.identity_scheme_version = source.identity_scheme_version
        AND binding.source_entry_key = source.target_key AND binding.binding_state = 'active'
      JOIN private.active_word_entries AS entry
        ON entry.id = binding.word_entry_id AND entry.dictionary_id = binding.dictionary_id
      JOIN private.platform_v2_headword_groups AS article
        ON article.management_kind = 'source' AND article.dictionary_id = binding.dictionary_id
        AND article.identity_scheme_version = binding.identity_scheme_version
        AND article.source_group_key = binding.source_group_key
      WHERE p_catalog OR private.entry_access_v1(p_user_id, entry.id, 'browse')
    )
    SELECT jsonb_build_object('targets', COALESCE(jsonb_agg(jsonb_build_object(
      'sourceEntryId', source_id, 'targetSourceEntryKey', target_key,
      'entryId', target_id, 'headwordGroupId', group_id
    ) ORDER BY source_id, target_key), '[]'::jsonb))
    FROM resolved
  );
END;
$resolver$;

REVOKE ALL ON FUNCTION public.resolve_platform_v2_lexical_targets(uuid,boolean,jsonb)
  FROM PUBLIC, anon, authenticated, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.resolve_platform_v2_lexical_targets(uuid,boolean,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
