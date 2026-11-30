BEGIN;

-- The public stats reader used to compute UTC daily counters and then overwrite
-- them with study-day counters. Reuse the study-day reader for all eleven fields
-- so the dictionary checks and the materialized entry set serve every counter.
DO $migration$
DECLARE
  routine regprocedure := 'private.training_local_daily_stats_v1(uuid,text[],uuid,text,text)'::regprocedure;
  definition text := pg_get_functiondef(routine);
  old_scope constant text := $original$WITH accessible_entries AS (
      SELECT w.id
      FROM word_entries w
      WHERE (w.dictionary_id IS NULL OR w.dictionary_id = ANY(ARRAY(
          SELECT d.id
          FROM public.dictionaries d
          WHERE public.can_access_dictionary(p_user_id, d.id, 'read')
        )))
        AND (
              (p_list_id IS NULL AND w.is_nt2_2000 = true)
           OR (p_list_id IS NOT NULL AND v_list_type = 'curated' AND EXISTS (
                  SELECT 1 FROM word_list_items li
                  WHERE li.list_id = p_list_id AND li.word_id = w.id
              ))
           OR (p_list_id IS NOT NULL AND v_list_type = 'user' AND EXISTS (
                  SELECT 1 FROM user_word_list_items li
                  JOIN user_word_lists l ON l.id = li.list_id
                  WHERE li.list_id = p_list_id
                    AND li.word_id = w.id
                    AND l.user_id = p_user_id
              ))
        )
    )$original$;
  new_scope constant text := $scope$WITH scoped_entries AS MATERIALIZED (
      SELECT w.id, w.dictionary_id, w.archived_at
      FROM public.word_entries w
      WHERE p_list_id IS NULL AND w.is_nt2_2000
      UNION ALL
      SELECT w.id, w.dictionary_id, w.archived_at
      FROM public.word_list_items item
      JOIN public.word_entries w ON w.id = item.word_id
      WHERE v_list_type = 'curated' AND item.list_id = p_list_id
      UNION ALL
      SELECT w.id, w.dictionary_id, w.archived_at
      FROM public.user_word_lists list
      JOIN public.user_word_list_items item ON item.list_id = list.id
      JOIN public.word_entries w ON w.id = item.word_id
      WHERE v_list_type = 'user' AND list.id = p_list_id AND list.user_id = p_user_id
    ), scope_dictionaries AS MATERIALIZED (
      SELECT DISTINCT dictionary_id FROM scoped_entries WHERE dictionary_id IS NOT NULL
    ), readable_dictionaries AS MATERIALIZED (
      SELECT dictionary_id FROM scope_dictionaries
      WHERE public.can_access_dictionary(p_user_id, dictionary_id, 'read')
    ), accessible_entries AS MATERIALIZED (
      SELECT id, archived_at FROM scoped_entries
      WHERE dictionary_id IS NULL OR dictionary_id IN (SELECT dictionary_id FROM readable_dictionaries)
    )$scope$;

  result_marker constant text := '''newWordsToday'', introduced.new_words_today,';
  lifetime_fields constant text := $totals$
      'dailyNewLimit', COALESCE((SELECT daily_new_limit FROM public.user_settings WHERE user_id = p_user_id), 10),
      'totalWordsLearned', (
        SELECT count(DISTINCT status.entry_id)::int
        FROM public.user_card_status status
        JOIN accessible_entries entry ON entry.id = status.entry_id
        WHERE status.user_id = p_user_id AND status.card_type_id = ANY(v_modes) AND status.fsrs_enabled
      ),
      'totalWordsInList', (SELECT count(*)::int FROM accessible_entries WHERE archived_at IS NULL),
      $totals$;
BEGIN
  IF strpos(definition, new_scope) > 0 AND strpos(definition, lifetime_fields || result_marker) > 0 THEN
    RETURN;
  END IF;
  IF cardinality(string_to_array(definition, old_scope)) <> 2
     OR cardinality(string_to_array(definition, result_marker)) <> 2
     OR strpos(definition, lifetime_fields) > 0 THEN
    RAISE EXCEPTION 'Unexpected training statistics definition for %', routine;
  END IF;

  definition := replace(definition, old_scope, new_scope);
  EXECUTE replace(definition, result_marker, lifetime_fields || result_marker);
END
$migration$;

CREATE OR REPLACE FUNCTION public.get_detailed_training_stats(
  p_user_id uuid, p_modes text[], p_list_id uuid, p_list_type text, p_timezone text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'unauthorized: user_id does not match authenticated user';
  END IF;
  -- Both public overloads use the learner's saved timezone.
  RETURN private.training_local_daily_stats_v1(
    p_user_id, p_modes, p_list_id, p_list_type, private.training_user_timezone_v1(p_user_id)
  );
END;
$function$;

COMMIT;
