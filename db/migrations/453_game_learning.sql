BEGIN;

-- A learning round starts from the same visible meanings as All words.
-- Keep the learning subset separate so a visible partner can still be new.
CREATE FUNCTION public.word_games_learning_v1(p_candidates uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  learner uuid := auth.uid();
  visible jsonb;
  learning jsonb;
BEGIN
  -- Performs session, admission, language, candidate and dictionary checks.
  visible := public.word_games_scope_v1(p_candidates, ARRAY[]::uuid[], true, '',
    NULL, '{"parts":[],"article":null}'::jsonb, NULL)->'entryIds';

  WITH started AS (
    SELECT DISTINCT s.entry_id
    FROM public.user_card_status s
    WHERE s.user_id = learner AND s.card_type_id IN ('word-to-definition','definition-to-word')
      AND (s.in_learning OR s.fsrs_enabled)
  )
  SELECT coalesce(jsonb_agg(s.entry_id), '[]'::jsonb) INTO learning
  FROM started s JOIN jsonb_array_elements_text(visible) v(id) ON v.id::uuid = s.entry_id
  WHERE private.training_source_word_selected_v1(learner, s.entry_id, 'learning');

  RETURN jsonb_build_object('entryIds', visible, 'learningIds', learning);
END;
$$;

REVOKE ALL ON FUNCTION public.word_games_learning_v1(uuid[])
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.word_games_learning_v1(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
