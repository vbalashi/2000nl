BEGIN;

CREATE FUNCTION private.project_translation_training_candidate_v1(p_user_id uuid, p_target_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
    SELECT jsonb_build_object(
        'targetId', target.id,
        'targetKey', target.target_key,
        'entryId', target.entry_id,
        'contentNodeId', target.content_node_id,
        'family', 'translation',
        'direction', 'recall',
        'sourceRevision', target.source_revision,
        'sourceTextFingerprint', target.source_text_fingerprint,
        'sourcePath', node.diagnostic_locator,
        'state', private.platform_v2_training_exercise_state_json_v1(p_user_id, target.id)
    )
      FROM private.platform_v2_training_exercise_targets AS target
      JOIN private.platform_v2_content_nodes AS node
        ON node.id = target.content_node_id
       AND node.entry_id = target.entry_id
       AND node.kind = 'example'
       AND node.binding_state = 'active'
       AND node.source_text_fingerprint = target.source_text_fingerprint
     WHERE target.id = p_target_id
       AND target.family = 'translation'
       AND target.direction = 'recall'
       AND target.visibility_state = 'active';
$$;
REVOKE ALL ON FUNCTION private.project_translation_training_candidate_v1(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.read_platform_v2_translation_training_session_next(p_user_id uuid, p_session_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
    AS $$
DECLARE
    v_session public.training_sessions%rowtype;
    v_member public.training_session_exercise_members%rowtype;
    v_payload jsonb;
    v_remaining integer;
BEGIN
    IF (select auth.uid()) IS NULL OR p_user_id IS DISTINCT FROM (select auth.uid()) THEN
        RAISE EXCEPTION 'unauthorized: user_id does not match authenticated user';
    END IF;
    SELECT * INTO v_session
      FROM public.training_sessions
     WHERE id = p_session_id AND user_id = p_user_id AND exercise_family = 'translation';
    IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not-member'); END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.training_active_runs
         WHERE user_id = p_user_id AND session_id = p_session_id
    ) THEN
        RETURN jsonb_build_object('status', 'superseded', 'sessionId', p_session_id);
    END IF;

    SELECT member.* INTO v_member
      FROM public.training_session_exercise_members AS member
     WHERE member.session_id = p_session_id
       AND member.consumed_at IS NULL AND member.unavailable_at IS NULL
     ORDER BY member.ordinal LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'status', CASE WHEN v_session.completed_at IS NOT NULL
                THEN COALESCE(v_session.completion_reason, 'completed') ELSE 'exhausted' END,
            'sessionId', p_session_id,
            'completedActions', COALESCE((
                SELECT count(*)::integer FROM public.training_session_exercise_members
                 WHERE session_id = p_session_id AND consumed_at IS NOT NULL
            ), 0),
            'requestedTotal', v_session.requested_total
        );
    END IF;
    IF NOT EXISTS (
        SELECT 1
          FROM private.platform_v2_training_exercise_targets AS target
          JOIN private.active_word_entries AS entry ON entry.id = target.entry_id
         WHERE target.id = v_member.target_id
           AND target.family = 'translation' AND target.direction = 'recall'
           AND private.entry_access_v1(p_user_id,entry.id,'train')
           AND private.platform_v2_training_ordinary_meaning_eligible_v1(p_user_id, target.entry_id)
    ) THEN
        SELECT count(*)::integer INTO v_remaining
          FROM public.training_session_exercise_members
         WHERE session_id = p_session_id AND consumed_at IS NULL AND unavailable_at IS NULL;
        RETURN jsonb_build_object(
            'status', 'unavailable', 'sessionId', p_session_id,
            'ordinal', v_member.ordinal, 'targetId', v_member.target_id,
            'reason', 'dictionary-access-revoked', 'remaining', v_remaining
        );
    END IF;

    IF EXISTS (SELECT 1 FROM private.platform_v2_training_exercise_targets target
      WHERE target.id=v_member.target_id
        AND private.training_pair_excluded_v1(p_user_id, 'translation', target.entry_id,
          target.content_node_id, target.source_text_fingerprint, NULL)) THEN
      SELECT count(*)::integer INTO v_remaining FROM public.training_session_exercise_members
        WHERE session_id=p_session_id AND consumed_at IS NULL AND unavailable_at IS NULL;
      RETURN jsonb_build_object('status','unavailable','sessionId',p_session_id,
        'ordinal',v_member.ordinal,'targetId',v_member.target_id,
        'reason','pair-excluded','remaining',v_remaining);
    END IF;

    v_payload := private.project_translation_training_candidate_v1(p_user_id,v_member.target_id);
    IF v_payload IS NULL THEN
        SELECT count(*)::integer INTO v_remaining
          FROM public.training_session_exercise_members
         WHERE session_id = p_session_id AND consumed_at IS NULL AND unavailable_at IS NULL;
        RETURN jsonb_build_object(
            'status', 'unavailable', 'sessionId', p_session_id,
            'ordinal', v_member.ordinal, 'targetId', v_member.target_id,
            'reason', 'projection-missing', 'remaining', v_remaining
        );
    END IF;
    RETURN v_payload || jsonb_build_object(
        'status', 'ready', 'sessionId', p_session_id,
        'ordinal', v_member.ordinal, 'queueSource', v_member.queue_source
    );
END;
$$;

CREATE FUNCTION private.reserve_next_exercise_training_card_v1(p_user_id uuid, p_session_id uuid, p_current_target_id uuid, p_family text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  generation bigint;
  reference_now timestamptz := private.training_reference_now_v1();
  deadline timestamptz;
  first_id uuid;
  member public.training_session_exercise_members;
  target private.platform_v2_training_exercise_targets;
  source public.word_entries%ROWTYPE;
  candidate jsonb;
  permit private.training_current_card_permits;
  previous private.training_current_card_permits;
  author uuid;
BEGIN
  generation := private.require_active_training_session_v1(p_user_id, p_session_id);
  SELECT LEAST(s.expires_at, reference_now + interval '2 minutes') INTO deadline
    FROM public.training_sessions s
    WHERE s.id=p_session_id AND s.user_id=p_user_id AND s.exercise_family=p_family
      AND s.completed_at IS NULL AND s.superseded_at IS NULL AND s.expires_at>reference_now;
  IF NOT FOUND THEN RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501'; END IF;

  SELECT m.target_id INTO first_id FROM public.training_session_exercise_members m
    WHERE m.session_id=p_session_id AND m.consumed_at IS NULL AND m.unavailable_at IS NULL
    ORDER BY m.ordinal LIMIT 1;
  IF first_id IS NULL OR first_id IS DISTINCT FROM p_current_target_id OR NOT EXISTS (
      SELECT 1 FROM private.training_current_card_permits current_card
      WHERE current_card.user_id=p_user_id AND current_card.session_id=p_session_id
        AND current_card.run_generation=generation AND current_card.target_id=first_id
        AND private.current_training_permit_valid_v1(current_card)
  ) THEN RAISE EXCEPTION 'current_training_target_not_current' USING ERRCODE='42501'; END IF;

  SELECT m.* INTO member FROM public.training_session_exercise_members m
    WHERE m.session_id=p_session_id AND m.consumed_at IS NULL AND m.unavailable_at IS NULL
    ORDER BY m.ordinal OFFSET 1 LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO target FROM private.platform_v2_training_exercise_targets t WHERE t.id=member.target_id;
  IF NOT FOUND OR target.family IS DISTINCT FROM p_family OR private.next_training_card_has_access_v1(p_user_id,target.entry_id) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO source FROM public.word_entries WHERE id=target.entry_id FOR SHARE;
  IF NOT FOUND OR source.archived_at IS NOT NULL
    OR NOT private.platform_v2_training_ordinary_meaning_eligible_v1(p_user_id,target.entry_id)
    OR private.training_pair_excluded_v1(p_user_id,p_family,target.entry_id,target.content_node_id,target.source_text_fingerprint,NULL)
    THEN RETURN NULL; END IF;
  candidate := CASE p_family
    WHEN 'idiom' THEN private.project_idiom_training_candidate_v1(p_user_id,member.target_id)
    WHEN 'translation' THEN private.project_translation_training_candidate_v1(p_user_id,member.target_id)
  END || jsonb_build_object('status','ready','sessionId',p_session_id,'ordinal',member.ordinal,'queueSource',member.queue_source);
  IF candidate IS NULL THEN RETURN NULL; END IF;

  SELECT d.owner_user_id INTO author FROM public.dictionaries d
    WHERE d.id=source.dictionary_id AND d.kind='user' AND source.management_kind='user'
      AND d.owner_user_id IS DISTINCT FROM p_user_id;
  permit.user_id := p_user_id;
  permit.session_id := p_session_id;
  permit.run_generation := generation;
  permit.entry_id := target.entry_id;
  permit.target_id := (candidate->>'targetId')::uuid;
  permit.direction := candidate->>'direction';
  permit.card_type_id := p_family||':'||permit.direction;
  permit.content_version := source.content_version;
  permit.state_revision := COALESCE(candidate->'state'->>'stateRevision','untracked');
  permit.source_revision := candidate->>'sourceRevision';
  permit.source_text_fingerprint := candidate->>'sourceTextFingerprint';
  permit.issued_at := reference_now;
  permit.expires_at := deadline;
  permit.shared_author_user_id := author;
  permit.shared_author_dictionary_id := CASE WHEN author IS NOT NULL THEN source.dictionary_id END;

  SELECT (stored.permit).* INTO previous
    FROM private.training_next_card_permits stored WHERE stored.user_id=p_user_id;
  permit.permit_id := CASE WHEN previous.session_id=p_session_id AND previous.run_generation=generation
    AND previous.target_id=permit.target_id AND previous.content_version=permit.content_version
    AND previous.state_revision=permit.state_revision AND previous.source_revision=permit.source_revision
    AND previous.source_text_fingerprint=permit.source_text_fingerprint AND previous.expires_at>reference_now
    AND previous.shared_author_user_id IS NOT DISTINCT FROM author
    THEN previous.permit_id ELSE gen_random_uuid() END;

  INSERT INTO private.training_next_card_permits VALUES (p_user_id, permit)
    ON CONFLICT (user_id) DO UPDATE SET permit=EXCLUDED.permit;
  RETURN jsonb_build_object('permitId',permit.permit_id,'expiresAt',deadline,'runGeneration',generation,
    'sourceVersion',permit.content_version,'candidate',candidate);
END;
$$;

CREATE FUNCTION private.promote_next_exercise_training_card_v1(
  p_user_id uuid, p_session_id uuid, p_entry_id uuid, p_card_type_id text, p_content_version bigint,
  p_state_revision text, p_target_id uuid, p_direction text, p_permit_id uuid, p_family text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
DECLARE
  generation bigint;
  permit private.training_current_card_permits;
  candidate jsonb;
BEGIN
  generation := private.require_active_training_session_v1(p_user_id,p_session_id);
  SELECT (stored.permit).* INTO permit FROM private.training_next_card_permits stored
    WHERE stored.user_id=p_user_id;
  IF p_permit_id IS NULL OR split_part(p_card_type_id,':',1) IS DISTINCT FROM p_family
    OR permit.permit_id IS DISTINCT FROM p_permit_id
    OR permit.session_id IS DISTINCT FROM p_session_id OR permit.run_generation IS DISTINCT FROM generation
    OR permit.entry_id IS DISTINCT FROM p_entry_id OR permit.target_id IS DISTINCT FROM p_target_id
    OR permit.direction IS DISTINCT FROM p_direction OR permit.card_type_id IS DISTINCT FROM p_card_type_id
    OR permit.content_version IS DISTINCT FROM p_content_version OR permit.state_revision IS DISTINCT FROM p_state_revision
    OR private.current_training_permit_valid_v1(permit) IS NOT TRUE
    OR private.next_training_card_has_access_v1(p_user_id,p_entry_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'current_training_card_unavailable' USING ERRCODE='42501';
  END IF;
  candidate := CASE p_family
    WHEN 'idiom' THEN public.read_platform_v2_idiom_training_session_next(p_user_id,p_session_id)
    WHEN 'translation' THEN public.read_platform_v2_translation_training_session_next(p_user_id,p_session_id)
  END;
  IF candidate->>'status' IS DISTINCT FROM 'ready' OR (candidate->>'targetId')::uuid IS DISTINCT FROM p_target_id THEN
    RAISE EXCEPTION 'current_training_target_not_next' USING ERRCODE='42501';
  END IF;
  IF candidate->>'sourceRevision' IS DISTINCT FROM permit.source_revision
    OR candidate->>'sourceTextFingerprint' IS DISTINCT FROM permit.source_text_fingerprint
    OR COALESCE(candidate->'state'->>'stateRevision','untracked') IS DISTINCT FROM permit.state_revision THEN
    RAISE EXCEPTION 'current_training_content_changed' USING ERRCODE='40001';
  END IF;
  -- The existing acknowledgement owns current authority, including repeat
  -- promotion after a lost response. The reserve ID itself never grants reads.
  RETURN public.acknowledge_current_training_card_v1(
    p_user_id,p_session_id,p_entry_id,p_card_type_id,p_content_version,p_state_revision,p_target_id,p_direction);
END;
$$;

REVOKE ALL ON FUNCTION private.reserve_next_exercise_training_card_v1(uuid,uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.promote_next_exercise_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reserve_next_idiom_training_card_v1(p_user_id uuid, p_session_id uuid, p_current_target_id uuid)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
  SELECT private.reserve_next_exercise_training_card_v1(p_user_id,p_session_id,p_current_target_id,'idiom')
$$;

CREATE OR REPLACE FUNCTION public.promote_next_idiom_training_card_v1(
  p_user_id uuid, p_session_id uuid, p_entry_id uuid, p_card_type_id text, p_content_version bigint,
  p_state_revision text, p_target_id uuid, p_direction text, p_permit_id uuid
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
  SELECT private.promote_next_exercise_training_card_v1(
    p_user_id,p_session_id,p_entry_id,p_card_type_id,p_content_version,p_state_revision,p_target_id,p_direction,p_permit_id,'idiom')
$$;

CREATE OR REPLACE FUNCTION public.reserve_next_translation_training_card_v1(p_user_id uuid, p_session_id uuid, p_current_target_id uuid)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
  SELECT private.reserve_next_exercise_training_card_v1(p_user_id,p_session_id,p_current_target_id,'translation')
$$;

CREATE OR REPLACE FUNCTION public.promote_next_translation_training_card_v1(
  p_user_id uuid, p_session_id uuid, p_entry_id uuid, p_card_type_id text, p_content_version bigint,
  p_state_revision text, p_target_id uuid, p_direction text, p_permit_id uuid
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path TO pg_catalog, public, private, pg_temp
AS $$
  SELECT private.promote_next_exercise_training_card_v1(
    p_user_id,p_session_id,p_entry_id,p_card_type_id,p_content_version,p_state_revision,p_target_id,p_direction,p_permit_id,'translation')
$$;

REVOKE ALL ON FUNCTION public.reserve_next_translation_training_card_v1(uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.promote_next_translation_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_next_translation_training_card_v1(uuid,uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promote_next_translation_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid) TO authenticated;

COMMIT;
