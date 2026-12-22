BEGIN;

-- Empty attempts have an idempotency key but no session or active-run authority.
-- Keep the existing, separate request namespaces for meanings and exercises.
CREATE TABLE private.empty_training_start_receipts (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  is_exercise boolean NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id, is_exercise)
);
ALTER TABLE private.empty_training_start_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.empty_training_start_receipts
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- DB439 serializes all starts for a principal, then lets the original start
-- routine validate replays even if a later request has changed generation.
DO $guard$
DECLARE
  routine regprocedure := 'private.guard_training_start_generation(uuid,uuid,bigint,boolean)'::regprocedure;
  body text := pg_get_functiondef(routine);
  marker constant text := 'IF (CASE WHEN p_is_exercise THEN EXISTS (';
BEGIN
  IF cardinality(string_to_array(body, marker)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected generation guard in %', routine;
  END IF;
  EXECUTE replace(body, marker, $patch$IF EXISTS (
    SELECT 1 FROM private.empty_training_start_receipts
    WHERE user_id = p_user_id AND request_id = p_request_id AND is_exercise = p_is_exercise
  ) OR (CASE WHEN p_is_exercise THEN EXISTS ($patch$);
END
$guard$;

-- Both legacy and current RPCs converge on these two claim functions.
-- Keep their original request canonicalization, locking and successful replay.
-- Queue insertion fires the active-run trigger *before* members are resolved.
-- A subtransaction rolls back that claim and all its effects if the actual
-- queue is empty. Nothing is re-planned or restored from a stale snapshot.
DO $meaning$
DECLARE
  routine regprocedure;
  body text;
  enter_marker constant text := 'v_latched := private.start_training_session_latch_v1(';
  exit_marker constant text := 'v_session_id := (v_latched->>''sessionId'')::uuid;';
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.claim_training_session_start_v1(uuid,text[],uuid,text,text,jsonb,text,uuid)'::regprocedure,
    'private.claim_training_session_start_v1(uuid,text[],uuid,text,text,jsonb,text,uuid,integer)'::regprocedure
  ] LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, enter_marker)) <> 2
      OR cardinality(string_to_array(body, exit_marker)) <> 2
      OR strpos(body, 'pg_advisory_xact_lock') = 0
      OR strpos(body, 'pg_advisory_xact_lock') > strpos(body, enter_marker)
      OR strpos(body, enter_marker) > strpos(body, exit_marker) THEN
      RAISE EXCEPTION 'Unexpected meaning start in %', routine;
    END IF;
    body := replace(body, enter_marker, $patch$SELECT request_hash INTO v_receipt.request_hash
  FROM private.empty_training_start_receipts
  WHERE user_id = p_user_id AND request_id = p_request_id AND NOT is_exercise;
  IF FOUND THEN
    IF v_receipt.request_hash IS DISTINCT FROM v_request_hash THEN
      RAISE EXCEPTION 'training_run_start_idempotency_conflict';
    END IF;
    RETURN '{"runStatus":"empty","plannedTotal":0}'::jsonb;
  END IF;

  BEGIN
    $patch$ || enter_marker);
    body := replace(body, exit_marker, $patch$  IF v_latched->'plannedTotal' = '0'::jsonb THEN
      RAISE EXCEPTION 'empty_meaning_queue' USING ERRCODE = 'P0451';
    END IF;
  EXCEPTION WHEN SQLSTATE 'P0451' THEN
    IF v_latched->'plannedTotal' IS DISTINCT FROM '0'::jsonb THEN RAISE; END IF;
    INSERT INTO private.empty_training_start_receipts(user_id, request_id, is_exercise, request_hash)
      VALUES (p_user_id, p_request_id, false, v_request_hash);
    RETURN '{"runStatus":"empty","plannedTotal":0}'::jsonb;
  END;

  $patch$ || exit_marker);
    EXECUTE body;
  END LOOP;
END
$meaning$;

COMMIT;
