BEGIN;

-- Kept outside client-readable events: an old receipt must never grant access
-- to an edition, or even disclose that it was used after access is revoked.
CREATE TABLE private.training_link_presentations (
  event_id uuid PRIMARY KEY REFERENCES public.user_card_action_events(id) ON DELETE CASCADE,
  ordinal bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid NOT NULL,
  target_entry_id uuid NOT NULL,
  card_type_id text NOT NULL,
  run_id uuid NOT NULL,
  session_id uuid,
  displayed_entry_id uuid NOT NULL
);
ALTER TABLE private.training_link_presentations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.training_link_presentations FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.training_link_presentations_ordinal_seq
  FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX training_link_last_answer ON private.training_link_presentations
  (user_id,target_entry_id,card_type_id,run_id,ordinal DESC);

-- Direction-specific. Undo Known removes that decision from the sequence
-- without erasing its provenance. Reads, prefetch and retries never advance it.
CREATE OR REPLACE FUNCTION private.training_link_last_display_v1(
  p_user_id uuid,p_entry_id uuid,p_card_type_id text,p_run_id uuid
) RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT a.displayed_entry_id FROM private.training_link_presentations a
  WHERE a.user_id=p_user_id AND a.target_entry_id=p_entry_id
    AND a.card_type_id=p_card_type_id AND a.run_id=p_run_id
    AND NOT EXISTS (
      SELECT FROM public.user_card_known_marks m
      WHERE m.mark_event_id=a.event_id AND m.undo_event_id IS NOT NULL
    )
  ORDER BY a.ordinal DESC LIMIT 1
$$;

-- Bind a completed receipt to the presented material under the action locks.
CREATE FUNCTION private.record_training_link_answer_v1(
  receipt jsonb,p_user_id uuid,p_action_id text,p_entry_id uuid,p_card_type_id text,
  p_auth_kind text,p_training_session_id uuid,p_displayed_entry_id uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  accepted_event uuid;
  active_run uuid;
  expected uuid;
BEGIN
  accepted_event := (receipt->>'eventId')::uuid;
  IF receipt->>'status'='duplicate' THEN
    SELECT displayed_entry_id INTO expected FROM private.training_link_presentations
      WHERE event_id=accepted_event AND user_id=p_user_id;
    IF coalesce(expected,p_entry_id) IS DISTINCT FROM coalesce(p_displayed_entry_id,p_entry_id) THEN
      RAISE EXCEPTION 'platform_action_idempotency_conflict';
    END IF;
    RETURN receipt;
  END IF;
  -- A null display and no session is the dedicated Library path.
  IF p_training_session_id IS NULL AND p_displayed_entry_id IS NULL THEN RETURN receipt; END IF;
  IF p_action_id='undo-known'
     OR p_auth_kind IS DISTINCT FROM 'first_party'
     OR p_card_type_id NOT IN ('word-to-definition','definition-to-word') THEN
    IF p_displayed_entry_id IS DISTINCT FROM p_entry_id THEN
      RAISE EXCEPTION 'platform_card_state_conflict';
    END IF;
    RETURN receipt;
  END IF;
  SELECT run_id INTO active_run FROM private.training_links
    WHERE user_id=p_user_id AND target_entry_id=p_entry_id FOR SHARE;
  IF active_run IS NULL THEN
    IF p_displayed_entry_id IS DISTINCT FROM p_entry_id THEN
      RAISE EXCEPTION 'platform_card_state_conflict';
    END IF;
    RETURN receipt;
  END IF;
  expected := private.training_link_display_v1(p_user_id,p_entry_id,p_card_type_id);
  IF expected IS NULL OR expected IS DISTINCT FROM p_displayed_entry_id THEN
    RAISE EXCEPTION 'platform_card_state_conflict';
  END IF;
  -- The existing session consumer also tolerates already-consumed members
  -- for retry. A *new* event must not reuse such a turn with a fresh revision.
  IF p_training_session_id IS NOT NULL AND EXISTS (
    SELECT FROM private.training_link_presentations a
    WHERE a.user_id=p_user_id AND a.target_entry_id=p_entry_id
      AND a.card_type_id=p_card_type_id AND a.run_id=active_run
      AND a.session_id=p_training_session_id
  ) THEN RAISE EXCEPTION 'platform_card_state_conflict'; END IF;
  INSERT INTO private.training_link_presentations(
    event_id,user_id,target_entry_id,card_type_id,run_id,session_id,displayed_entry_id
  ) VALUES (accepted_event,p_user_id,p_entry_id,p_card_type_id,active_run,p_training_session_id,expected);
  RETURN receipt;
END
$$;

REVOKE ALL ON FUNCTION private.record_training_link_answer_v1(jsonb,uuid,text,uuid,text,text,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Both signatures retain the actual active-run guard, Library routing, lock
-- order and immutable receipt handling from the installed action boundary.
DO $actions$
DECLARE
  body text := pg_get_functiondef('public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid)'::regprocedure);
  signature constant text := 'p_training_session_id uuid)';
  session_call constant text := 'RETURN private.perform_platform_v2_card_action_session_latch_v1(';
  session_end constant text := E'    p_training_session_id\n  );';
  return_receipt constant text := 'RETURN private.record_training_link_answer_v1(
      v_response,p_user_id,p_action_id,p_entry_id,p_card_type_id,
      p_auth_kind,p_training_session_id,p_displayed_entry_id);';
BEGIN
  IF cardinality(string_to_array(body,signature))<>2
    OR cardinality(string_to_array(body,'RETURN v_response;'))<>2
    OR cardinality(string_to_array(body,session_call))<>2
    OR cardinality(string_to_array(body,session_end))<>2
    OR cardinality(string_to_array(body,'v_response jsonb;'))<>2 THEN
    RAISE EXCEPTION 'Unexpected session action routing';
  END IF;
  body := replace(body,'RETURN v_response;',return_receipt);
  body := replace(body,session_call,'v_response := private.perform_platform_v2_card_action_session_latch_v1(');
  body := replace(body,session_end,session_end || E'\n  ' || return_receipt);
  EXECUTE replace(body,signature,'p_training_session_id uuid, p_displayed_entry_id uuid)');
  EXECUTE replace(body,'v_response jsonb;', 'v_response jsonb;
    p_displayed_entry_id uuid := CASE WHEN p_training_session_id IS NOT NULL THEN p_entry_id END;');
END
$actions$;
REVOKE ALL ON FUNCTION
  public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid),
  public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION
  public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid),
  public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid,uuid)
  TO service_role;

-- Reviews also pass the scheduler exclusion. Guard Known and Undo at the
-- shared write boundary, after the immutable duplicate receipt shortcut.
DO $guard$
DECLARE
  body text := pg_get_functiondef('private.perform_platform_v2_card_action_without_verifiable_receipt(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text)'::regprocedure);
  marker text := 'PERFORM id FROM public.word_entries WHERE id=p_entry_id FOR SHARE;';
BEGIN
  IF cardinality(string_to_array(body,marker)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected card action write boundary';
  END IF;
  EXECUTE replace(body,marker,$guarded$
    IF private.training_link_excluded(p_user_id,p_entry_id) THEN
      RAISE EXCEPTION 'training_pair_excluded';
    END IF;
    $guarded$ || marker);
END
$guard$;

-- Protect retained schedules even from older RPCs and direct self-service
-- writes. Account deletion must still be able to cascade through both tables.
CREATE FUNCTION private.protect_linked_source_schedule_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND private.training_link_excluded(OLD.user_id,OLD.entry_id)
     AND EXISTS (SELECT FROM auth.users WHERE id=OLD.user_id) THEN
    RAISE EXCEPTION 'training_pair_excluded';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF private.training_link_excluded(NEW.user_id,NEW.entry_id) THEN
    RAISE EXCEPTION 'training_pair_excluded';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.protect_linked_source_schedule_v1()
  FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER protect_linked_source_schedule
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_card_status
  FOR EACH ROW EXECUTE FUNCTION private.protect_linked_source_schedule_v1();

-- Legacy review/start RPCs have no expected state revision. Linked targets
-- must go through the revision-checked action boundary instead.
DO $legacy$
DECLARE
  routine regprocedure;
  body text;
  marker text := 'PERFORM private.lock_shared_learning_source_v1(p_user_id,p_entry_id);';
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.handle_card_review(uuid,uuid,text,text,uuid)'::regprocedure,
    'public.start_learning_entry_card(uuid,uuid,text)'::regprocedure
  ] LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body,marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected legacy action boundary in %',routine;
    END IF;
    EXECUTE replace(body,marker,$guarded$
      IF EXISTS (SELECT FROM private.training_links
                 WHERE user_id=p_user_id AND target_entry_id=p_entry_id) THEN
        RAISE EXCEPTION 'platform_card_state_conflict';
      END IF;
      $guarded$ || marker);
  END LOOP;
END
$legacy$;
COMMIT;
