BEGIN;

-- Count first Learn actions for this finished session, including a resumed one.
-- Session bindings are private. Only the aggregate for the caller's run leaves SQL.
CREATE OR REPLACE FUNCTION public.get_training_session_new_meanings_v1(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  principal uuid := (SELECT auth.uid());
  result integer;
BEGIN
  IF principal IS NULL OR NOT COALESCE(private.api_session_allowed_v1(true), false)
    OR NOT COALESCE(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.training_sessions s
    WHERE s.id = p_session_id AND s.user_id = principal
      AND s.exercise_family = 'meaning' AND s.completed_at IS NOT NULL
      AND s.superseded_at IS NULL
  ) THEN RETURN NULL; END IF;

  -- Queue source alone is not evidence: the reverse card may also have
  -- been planned as new. Require the exact event accepted for this member.
  WITH starts AS MATERIALIZED (
    SELECT e.entry_id, min(e.created_at) AS started_at
    FROM public.training_session_members m
    JOIN public.user_card_action_events e ON e.user_id = principal
      AND e.entry_id = m.entry_id AND e.card_type_id = m.card_type_id
      AND e.action = 'start-learning'
    JOIN public.training_session_action_bindings b ON b.user_id = principal
      AND b.session_id = m.session_id AND b.entry_id = m.entry_id
      AND b.card_type_id = m.card_type_id AND b.client_event_id::text = e.client_event_id
    WHERE m.session_id = p_session_id AND m.consumed_at IS NOT NULL
      AND m.card_type_id IN ('word-to-definition','definition-to-word')
    GROUP BY e.entry_id
  )
  SELECT count(*)::integer INTO result FROM starts s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.user_card_action_events earlier
    WHERE earlier.user_id = principal AND earlier.entry_id = s.entry_id
      AND earlier.card_type_id IN ('word-to-definition','definition-to-word')
      AND earlier.action IN ('start-learning','review-card','mark-known')
      AND earlier.created_at < s.started_at
  ) AND NOT EXISTS (
    -- Reviews can predate the action ledger.
    SELECT 1 FROM public.user_review_log r
    WHERE r.user_id = principal AND r.word_id = s.entry_id
      AND r.mode IN ('word-to-definition','definition-to-word')
      AND (r.reviewed_at IS NULL OR r.reviewed_at < s.started_at)
  ) AND NOT EXISTS (
    -- Imported learning may have no action or review log. An automatically
    -- enabled sibling has zero encounters. A mere view doesn't count either.
    SELECT 1 FROM public.user_card_status prior
    WHERE prior.user_id = principal AND prior.entry_id = s.entry_id
      AND prior.card_type_id IN ('word-to-definition','definition-to-word')
      AND prior.fsrs_enabled AND NOT prior.hidden
      AND (prior.last_reviewed_at < s.started_at OR
        (prior.seen_count > 0 AND prior.last_seen_at < s.started_at))
  );
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_training_session_new_meanings_v1(uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.get_training_session_new_meanings_v1(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
