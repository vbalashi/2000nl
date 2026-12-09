BEGIN;

-- A reserved display does not replace the current display permit or grant reads.
CREATE TABLE private.training_next_card_permits (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  permit private.training_current_card_permits NOT NULL
);
ALTER TABLE private.training_next_card_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.training_next_card_permits FROM PUBLIC, anon, authenticated, service_role;

-- Match current-card issuance, including locks used by direct root writers.
CREATE FUNCTION private.next_training_card_has_access_v1(p_user_id uuid, p_entry_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  author uuid;
  roots uuid[];
BEGIN
  PERFORM private.lock_shared_learning_source_v1(p_user_id,p_entry_id);
  SELECT d.owner_user_id INTO author FROM public.word_entries e
  JOIN public.dictionaries d ON d.id=e.dictionary_id
  WHERE e.id=p_entry_id AND d.kind='user' AND e.management_kind='user'
    AND d.owner_user_id IS DISTINCT FROM p_user_id;
  IF author IS NOT NULL THEN
    SELECT COALESCE(array_agg(DISTINCT path.root_id ORDER BY path.root_id),ARRAY[]::uuid[])
    INTO roots FROM private.collection_access_paths_for_user_v1(p_user_id) path
    JOIN public.user_word_list_items item ON item.list_id=path.collection_id
    WHERE path.owner_user_id=author AND item.word_id=p_entry_id;
    PERFORM root.id FROM private.collection_sharing_roots root
    WHERE root.id=ANY(roots) ORDER BY root.id FOR SHARE;
    PERFORM root.id FROM private.label_sharing_roots root
    WHERE root.id=ANY(roots) ORDER BY root.id FOR SHARE;
    IF NOT EXISTS (
      SELECT 1 FROM private.shared_author_entry_memberships_v1 shared
      WHERE shared.user_id=p_user_id AND shared.entry_id=p_entry_id AND shared.root_id=ANY(roots)
    ) THEN RETURN false; END IF;
  END IF;
  RETURN private.entry_access_v1(p_user_id,p_entry_id,'train');
END;
$$;
REVOKE ALL ON FUNCTION private.next_training_card_has_access_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.reserve_next_training_card_v1(
  p_user_id uuid, p_session_id uuid, p_entry_id uuid, p_card_type_id text,
  p_content_version bigint, p_state_revision text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  generation bigint;
  expires_at timestamptz;
  issued_at timestamptz := private.training_reference_now_v1();
  source public.word_entries%ROWTYPE;
  expected public.training_session_members%ROWTYPE;
  author uuid;
  revision text;
  reservation private.training_current_card_permits;
  previous_id uuid;
BEGIN
  generation := private.require_active_training_session_v1(p_user_id, p_session_id);
  SELECT LEAST(s.expires_at, issued_at + interval '2 minutes') INTO expires_at
  FROM public.training_sessions s
  WHERE s.id=p_session_id AND s.user_id=p_user_id AND s.exercise_family='meaning'
    AND s.completed_at IS NULL AND s.superseded_at IS NULL AND s.expires_at>issued_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501'; END IF;

  SELECT * INTO expected FROM public.training_session_members m
  WHERE m.session_id=p_session_id AND m.consumed_at IS NULL AND m.unavailable_at IS NULL
  ORDER BY m.ordinal OFFSET 1 LIMIT 1;
  IF NOT FOUND OR expected.entry_id IS DISTINCT FROM p_entry_id
    OR expected.card_type_id IS DISTINCT FROM p_card_type_id THEN
    RAISE EXCEPTION 'current_training_target_not_next' USING ERRCODE='42501';
  END IF;

  -- The prior answer may have made an existing reservation current before
  -- the browser has promoted it. Keep that reservation until promotion.
  IF EXISTS (
    SELECT 1 FROM private.training_next_card_permits p
    JOIN LATERAL (
      SELECT m.entry_id, m.card_type_id FROM public.training_session_members m
      WHERE m.session_id=p_session_id AND m.consumed_at IS NULL AND m.unavailable_at IS NULL
      ORDER BY m.ordinal LIMIT 1
    ) first ON first.entry_id=(p.permit).entry_id AND first.card_type_id=(p.permit).card_type_id
    WHERE p.user_id=p_user_id AND (p.permit).session_id=p_session_id
      AND (p.permit).run_generation=generation AND (p.permit).expires_at>issued_at
      AND NOT EXISTS (
        SELECT 1 FROM private.training_current_card_permits current_card
        WHERE current_card.user_id=p_user_id AND current_card.session_id=p_session_id
          AND current_card.run_generation=generation AND current_card.entry_id=first.entry_id
          AND current_card.card_type_id=first.card_type_id
          AND private.current_training_permit_valid_v1(current_card)
      )
  ) THEN
    RAISE EXCEPTION 'current_training_reservation_pending' USING ERRCODE='42501';
  END IF;

  IF private.next_training_card_has_access_v1(p_user_id,p_entry_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501';
  END IF;
  SELECT * INTO source FROM public.word_entries e WHERE e.id=p_entry_id;
  IF NOT FOUND OR source.archived_at IS NOT NULL
    OR private.training_pair_excluded_v1(p_user_id,'meaning',p_entry_id,NULL,NULL,p_card_type_id) THEN
    RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501';
  END IF;
  SELECT COALESCE((SELECT s.state_revision::text FROM public.user_card_status s
      WHERE s.user_id=p_user_id AND s.entry_id=p_entry_id AND s.card_type_id=p_card_type_id),
      'untracked') INTO revision;
  IF source.content_version IS DISTINCT FROM p_content_version OR revision IS DISTINCT FROM p_state_revision THEN
    RAISE EXCEPTION 'current_training_content_changed' USING ERRCODE='40001';
  END IF;
  SELECT d.owner_user_id INTO author FROM public.dictionaries d
  WHERE d.id=source.dictionary_id AND d.kind='user' AND source.management_kind='user'
    AND d.owner_user_id IS DISTINCT FROM p_user_id;

  -- Keep the live ID during renewal so a click can use the prior HTTP response
  -- even while the renewed expiry is still in flight.
  SELECT (p.permit).permit_id INTO previous_id FROM private.training_next_card_permits p
  WHERE p.user_id=p_user_id AND (p.permit).session_id=p_session_id
    AND (p.permit).run_generation=generation AND (p.permit).entry_id=p_entry_id
    AND (p.permit).card_type_id=p_card_type_id AND (p.permit).content_version=p_content_version
    AND (p.permit).state_revision=p_state_revision AND (p.permit).expires_at>issued_at
    AND (p.permit).shared_author_user_id IS NOT DISTINCT FROM author;
  reservation.user_id := p_user_id;
  reservation.permit_id := COALESCE(previous_id,gen_random_uuid());
  reservation.session_id := p_session_id;
  reservation.run_generation := generation;
  reservation.entry_id := p_entry_id;
  reservation.card_type_id := p_card_type_id;
  reservation.content_version := p_content_version;
  reservation.state_revision := p_state_revision;
  reservation.issued_at := issued_at;
  reservation.expires_at := expires_at;
  reservation.shared_author_dictionary_id := CASE WHEN author IS NOT NULL THEN source.dictionary_id END;
  reservation.shared_author_user_id := author;
  INSERT INTO private.training_next_card_permits VALUES (p_user_id, reservation)
  ON CONFLICT (user_id) DO UPDATE SET permit=EXCLUDED.permit;
  RETURN jsonb_build_object('permitId', reservation.permit_id, 'expiresAt', expires_at, 'runGeneration', generation);
END;
$$;

CREATE FUNCTION public.promote_next_training_card_v1(
  p_user_id uuid, p_session_id uuid, p_entry_id uuid, p_card_type_id text,
  p_content_version bigint, p_state_revision text, p_permit_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  generation bigint;
  reservation private.training_current_card_permits;
  expected public.training_session_members%ROWTYPE;
  already_current boolean;
  access_ok boolean;
  free_material uuid[];
BEGIN
  generation := private.require_active_training_session_v1(p_user_id, p_session_id);
  -- Replays after an ambiguous response reuse the promoted permit.
  SELECT * INTO reservation FROM private.training_current_card_permits p
  WHERE p.user_id=p_user_id AND p.permit_id=p_permit_id;
  already_current := FOUND;
  IF NOT already_current THEN
    SELECT (p.permit).* INTO reservation FROM private.training_next_card_permits p
    WHERE p.user_id=p_user_id FOR UPDATE;
  END IF;
  SELECT * INTO expected FROM public.training_session_members m
  WHERE m.session_id=p_session_id AND m.consumed_at IS NULL AND m.unavailable_at IS NULL
  ORDER BY m.ordinal LIMIT 1;
  PERFORM private.lock_shared_learning_source_v1(p_user_id,p_entry_id);
  IF reservation.permit_id IS DISTINCT FROM p_permit_id OR p_permit_id IS NULL
    OR reservation.session_id IS DISTINCT FROM p_session_id
    OR reservation.run_generation IS DISTINCT FROM generation
    OR reservation.entry_id IS DISTINCT FROM p_entry_id
    OR reservation.card_type_id IS DISTINCT FROM p_card_type_id
    OR reservation.content_version IS DISTINCT FROM p_content_version
    OR reservation.state_revision IS DISTINCT FROM p_state_revision
    OR expected.entry_id IS DISTINCT FROM p_entry_id
    OR expected.card_type_id IS DISTINCT FROM p_card_type_id
    OR private.training_pair_excluded_v1(p_user_id,'meaning',p_entry_id,NULL,NULL,p_card_type_id)
    OR private.current_training_permit_valid_v1(reservation) IS NOT TRUE THEN
    RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501';
  END IF;
  access_ok := private.next_training_card_has_access_v1(p_user_id,p_entry_id);
  IF access_ok IS NOT TRUE THEN
    free_material := private.free_training_collections_v2(p_user_id);
    -- Grace is only for the last shared read path disappearing while the
    -- unarchived source and the learner's training entitlement are unchanged.
    IF reservation.shared_author_user_id IS NULL
      OR private.can_read_shared_author_entry_v1(p_user_id,p_entry_id)
      OR NOT EXISTS (SELECT 1 FROM public.word_entries e WHERE e.id=p_entry_id AND e.archived_at IS NULL)
      OR (free_material IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM private.free_training_entries_v2(p_user_id,free_material,p_entry_id)
      )) THEN
      RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501';
    END IF;
  END IF;
  IF NOT already_current AND access_ok THEN
    SELECT LEAST(s.expires_at, private.training_reference_now_v1() + interval '30 minutes')
    INTO reservation.expires_at FROM public.training_sessions s WHERE s.id=p_session_id;
  END IF;
  INSERT INTO private.training_current_card_permits SELECT (reservation).*
  ON CONFLICT (user_id) DO UPDATE SET
    permit_id=EXCLUDED.permit_id, session_id=EXCLUDED.session_id, run_generation=EXCLUDED.run_generation,
    entry_id=EXCLUDED.entry_id, card_type_id=EXCLUDED.card_type_id, content_version=EXCLUDED.content_version,
    state_revision=EXCLUDED.state_revision, target_id=NULL, direction=NULL, source_revision=NULL,
    source_text_fingerprint=NULL, issued_at=EXCLUDED.issued_at, expires_at=EXCLUDED.expires_at,
    shared_author_dictionary_id=EXCLUDED.shared_author_dictionary_id,
    shared_author_user_id=EXCLUDED.shared_author_user_id;
  DELETE FROM private.training_next_card_permits p
  WHERE p.user_id=p_user_id AND (p.permit).permit_id=p_permit_id;
  RETURN jsonb_build_object('permitId', p_permit_id, 'expiresAt', reservation.expires_at, 'runGeneration', generation);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_next_training_card_v1(uuid,uuid,uuid,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.promote_next_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_next_training_card_v1(uuid,uuid,uuid,text,bigint,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promote_next_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid) TO authenticated;

COMMIT;
