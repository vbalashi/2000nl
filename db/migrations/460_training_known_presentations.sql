BEGIN;

-- Keep the existing ordered session, revision and retry checks on both paths.
-- The old signature can only attest to the canonical article. Preserve its
-- request hash, including for retries which now explicitly send that article.
DO $known$
DECLARE
  legacy constant regprocedure := 'public.set_training_known_directions_as_principal_v1(uuid,uuid,uuid,text,text[],text,uuid)'::regprocedure;
  body text := pg_get_functiondef(legacy);
  signature constant text := 'p_client_event_id uuid)';
  declarations constant text := 'remaining_members integer;';
  hash_end constant text := 'p_expected_revision)::text';
  progress_read constant text := 'progress:=public.get_meaning_learning_progress_v1(';
  consume constant text := 'consumption:=private.consume_training_session_member(';
  add_mark constant text := 'PERFORM private.perform_platform_v2_card_action_non_session_latch_v1(p_user_id,''mark-known''';
  after_mark constant text := E'    END IF;\n  END LOOP;\n  -- This is an action inside the frozen run';
  marker text;
BEGIN
  FOREACH marker IN ARRAY ARRAY[signature,declarations,hash_end,progress_read,consume,add_mark,after_mark] LOOP
    IF cardinality(string_to_array(body,marker))<>2 THEN
      RAISE EXCEPTION 'Unexpected Known choice boundary at %', marker;
    END IF;
  END LOOP;
  body := replace(body,declarations,declarations || '
  linked_source uuid;
  mark_receipt jsonb;');
  body := replace(body,hash_end,$hash$p_expected_revision)::text ||
    CASE WHEN p_displayed_entry_id IS DISTINCT FROM p_entry_id
      THEN ':' || coalesce(p_displayed_entry_id::text,'null') ELSE '' END$hash$);
  body := replace(body,progress_read,$check$IF private.training_link_excluded(p_user_id,p_entry_id) THEN
    RAISE EXCEPTION 'training_pair_excluded';
  END IF;
  SELECT source_entry_id INTO linked_source FROM private.training_links
    WHERE user_id=p_user_id AND target_entry_id=p_entry_id FOR SHARE;
  IF FOUND THEN
    PERFORM private.lock_shared_learning_source_v1(p_user_id,linked_source);
    PERFORM 1 FROM public.user_settings WHERE user_id=p_user_id FOR SHARE;
    IF p_displayed_entry_id IS NULL OR p_displayed_entry_id IS DISTINCT FROM
        private.training_link_display_v1(p_user_id,p_entry_id,p_current_direction) THEN
      RAISE EXCEPTION 'platform_card_state_conflict';
    END IF;
  ELSIF p_displayed_entry_id IS DISTINCT FROM p_entry_id THEN
    RAISE EXCEPTION 'platform_card_state_conflict';
  END IF;
  $check$ || progress_read);
  -- An empty or sibling-only choice bypasses the current card's mark action.
  body := replace(body,consume,$eligible$IF EXISTS (
    SELECT FROM jsonb_array_elements(progress->'directions') d
    WHERE d->>'cardTypeId'=p_current_direction AND d->>'phase' IN ('hidden','frozen')
  ) THEN RAISE EXCEPTION 'platform_action_not_available'; END IF;
  $eligible$ || consume);
  body := replace(body,add_mark,replace(add_mark,'PERFORM ','mark_receipt := '));
  -- Only a new Known mark on the presented side is an answer. Changing the
  -- sibling, leaving both unchanged or undoing a mark never advances it.
  body := replace(body,after_mark,$record$      IF direction=p_current_direction AND linked_source IS NOT NULL THEN
        PERFORM private.record_training_link_answer_v1(mark_receipt,p_user_id,'mark-known',
          p_entry_id,direction,'first_party',p_session_id,p_displayed_entry_id);
      END IF;
$record$ || after_mark);
  EXECUTE replace(body,signature,'p_client_event_id uuid, p_displayed_entry_id uuid)');
  EXECUTE replace(body,declarations,declarations || '
  p_displayed_entry_id uuid := p_entry_id;');
  -- A retaining upgrade may run as a more privileged migration owner.
  EXECUTE format('ALTER FUNCTION public.set_training_known_directions_as_principal_v1(uuid,uuid,uuid,text,text[],text,uuid,uuid) OWNER TO %I',
    (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=legacy));
END
$known$;

REVOKE ALL ON FUNCTION public.set_training_known_directions_as_principal_v1(uuid,uuid,uuid,text,text[],text,uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_training_known_directions_as_principal_v1(uuid,uuid,uuid,text,text[],text,uuid,uuid)
  TO service_role;

-- An empty or sibling-only Known choice consumes the member without
-- changing the displayed card's revision or writing a presentation.
-- Only a replay of the original action may reuse a consumed member.
DO $guard$
DECLARE
  writer constant regprocedure := 'private.perform_platform_v2_card_action_session_latch_v1(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid)'::regprocedure;
  body text := pg_get_functiondef(writer);
  boundary constant text := $s$IF v_consumption->>'status' NOT IN ($s$;
BEGIN
  IF cardinality(string_to_array(body,boundary)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected session consumption boundary';
  END IF;
  EXECUTE replace(body,boundary,$body$IF v_consumption->>'status'='duplicate' AND v_response->>'status'='accepted' THEN
      RAISE EXCEPTION 'training_session_member_not_available';
    END IF;
    $body$ || boundary);
END
$guard$;
COMMIT;
