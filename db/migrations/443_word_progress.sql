BEGIN;

-- One ordinary recall direction. A manual mark wins while active. Clearing it
-- reveals the original memory state. Review dates do not erase earned progress.
CREATE FUNCTION private.word_progress_direction_v1(
  marked boolean, enabled boolean, hidden boolean, stability numeric, threshold numeric
) RETURNS integer LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN marked THEN 3
    WHEN enabled AND NOT hidden THEN CASE WHEN stability >= threshold THEN 2 ELSE 1 END
    ELSE 0
  END
$$;

REVOKE ALL ON FUNCTION private.word_progress_direction_v1(boolean,boolean,boolean,numeric,numeric)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Membership and progress come from one database snapshot. The list argument
-- narrows the enabled editorial catalog. Personal memberships always come from
-- the signed-in learner. A topic requests text for just its members; an entry
-- lookup restricts the whole projection and cannot expand the accessible set.
CREATE FUNCTION public.get_word_progress_v1(
  p_language_code text,
  p_list_ids uuid[],
  p_entry_id uuid DEFAULT NULL,
  p_topic_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  principal uuid := (SELECT auth.uid());
  threshold numeric;
  preferences jsonb;
  starters uuid[];
  result jsonb;
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true)
    OR NOT COALESCE(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_language_code IS NULL OR p_language_code !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
    OR p_list_ids IS NULL THEN
    RAISE EXCEPTION 'invalid_word_progress_scope' USING ERRCODE = '22023';
  END IF;

  SELECT graduation_threshold INTO threshold FROM public.training_scenarios
  WHERE id = 'understanding';
  IF threshold IS NULL THEN RAISE EXCEPTION 'word_progress_threshold_unavailable'; END IF;

  SELECT material_preferences INTO preferences FROM public.user_settings WHERE user_id = principal;
  IF COALESCE(preferences->'learningLanguages', '[]'::jsonb) <> '[]'::jsonb
    AND NOT (preferences->'learningLanguages' @>
      jsonb_build_array(jsonb_build_object('code', p_language_code, 'paused', false))) THEN
    RETURN '[]'::jsonb;
  END IF;
  starters := private.free_training_collections_v2(principal);

  WITH memberships AS (
    SELECT i.word_id, i.list_id, i.rank, NULL::timestamptz AS added_at, NULL::text AS name
    FROM public.get_enabled_curated_training_list_ids_v1(p_language_code) c
    JOIN public.word_list_items i ON i.list_id = c.id
    WHERE c.id = ANY(p_list_ids) AND (p_entry_id IS NULL OR i.word_id = p_entry_id)
    UNION ALL
    SELECT i.word_id, i.list_id, NULL, i.added_at, l.name
    FROM public.user_word_lists l
    JOIN public.user_word_list_items i ON i.list_id = l.id
    WHERE l.user_id = principal AND (p_entry_id IS NULL OR i.word_id = p_entry_id)
  ), grouped AS MATERIALIZED (
    SELECT m.word_id, array_agg(m.list_id ORDER BY m.list_id) AS lists,
      COALESCE(jsonb_agg(jsonb_build_object('id', m.list_id, 'name', m.name) ORDER BY m.list_id)
        FILTER (WHERE m.name IS NOT NULL), '[]'::jsonb) AS personal,
      min(m.rank) FILTER (WHERE m.list_id = p_topic_id) AS topic_rank,
      max(m.added_at) FILTER (WHERE m.list_id = p_topic_id) AS topic_added
    FROM memberships m GROUP BY m.word_id
  ), candidates AS MATERIALIZED (
    SELECT e.id, e.dictionary_id
    FROM grouped g JOIN private.active_word_entries e ON e.id = g.word_id
    WHERE e.language_code = p_language_code
      AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
      AND NOT private.dictionary_entry_reference_only_v1(e.management_kind, e.raw)
      AND (starters IS NULL OR e.id IN (
        SELECT entry_id FROM private.free_training_entries_v2(principal, starters, p_entry_id)
      ))
  ), sources AS MATERIALIZED (
    -- Resolve publication, reading entitlements and disabled sources once per
    -- dictionary. Borrowed private entries still need a live entry-level grant.
    SELECT d.id, d.kind, d.owner_user_id
    FROM public.dictionaries d
    WHERE d.id IN (SELECT dictionary_id FROM candidates) AND d.language_code = p_language_code
      AND NOT (COALESCE(preferences->'disabledDictionaryIds', '[]'::jsonb) ? d.id::text)
      AND (d.kind = 'user' OR (public.can_browse_dictionary(principal, d.id)
        AND public.can_access_dictionary(principal, d.id, 'read')))
  ), visible AS MATERIALIZED (
    SELECT c.id FROM candidates c LEFT JOIN sources d ON d.id = c.dictionary_id
    WHERE c.dictionary_id IS NULL OR d.kind <> 'user' OR d.owner_user_id = principal
      OR (d.kind = 'user' AND private.can_read_shared_author_entry_v1(principal, c.id))
  ), directions AS (
    SELECT v.id, mode.card_type_id,
      private.word_progress_direction_v1(k.id IS NOT NULL, s.fsrs_enabled, s.hidden,
        s.fsrs_stability, threshold) AS state
    FROM visible v CROSS JOIN (VALUES ('word-to-definition'), ('definition-to-word')) mode(card_type_id)
    LEFT JOIN public.user_card_status s ON s.user_id = principal AND s.entry_id = v.id
      AND s.card_type_id = mode.card_type_id
    LEFT JOIN public.user_card_known_marks k ON k.user_id = principal AND k.entry_id = v.id
      AND k.card_type_id = mode.card_type_id AND k.cleared_at IS NULL
  ), progress AS (
    SELECT id, max(state) FILTER (WHERE card_type_id = 'word-to-definition') AS direct,
      max(state) FILTER (WHERE card_type_id = 'definition-to-word') AS reverse
    FROM directions GROUP BY id
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', p.id, 'direct', p.direct, 'reverse', p.reverse,
      'lists', g.lists, 'personalLists', g.personal)
    || CASE WHEN detail.id IS NOT NULL THEN jsonb_build_object(
      'word', detail.headword, 'definition', COALESCE(
        NULLIF(btrim(detail.raw#>>'{meanings,0,definition}'), ''), detail.raw->>'definition', ''))
      ELSE '{}'::jsonb END
    ORDER BY (detail.id IS NOT NULL) DESC, g.topic_rank, g.topic_added DESC NULLS LAST, p.id
  ), '[]'::jsonb) INTO result
  FROM progress p JOIN grouped g ON g.word_id = p.id
  LEFT JOIN private.active_word_entries detail ON detail.id = p.id
    AND (p_entry_id IS NOT NULL OR p_topic_id = ANY(g.lists));
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_word_progress_v1(text,uuid[],uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.get_word_progress_v1(text,uuid[],uuid,uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
