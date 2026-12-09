BEGIN;

-- Persist each owner message and its bounded Support agent run as one recoverable
-- conversation row. The UI never supplies an actor role or timestamp.
CREATE TABLE public.support_request_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  owner_message text NOT NULL CHECK (length(btrim(owner_message)) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  agent_response text CHECK (agent_response IS NULL OR length(agent_response) <= 12000),
  error_code text CHECK (error_code IS NULL OR error_code IN ('runner_unavailable','agent_failed','empty_response')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  UNIQUE (request_id, idempotency_key),
  CHECK ((status = 'completed') = (agent_response IS NOT NULL)),
  CHECK ((status = 'failed') = (error_code IS NOT NULL))
);
CREATE INDEX support_request_runs_queue ON public.support_request_runs(status, created_at)
  WHERE status IN ('queued','running');
CREATE INDEX support_request_runs_history ON public.support_request_runs(request_id, created_at, id);
ALTER TABLE public.support_request_events DROP CONSTRAINT support_request_events_kind_check;
ALTER TABLE public.support_request_events ADD CONSTRAINT support_request_events_kind_check CHECK (kind IN (
  'status_changed','waiting_changed','archived','candidate_revision_created','candidate_accepted',
  'candidate_rejected','quote_selected','evidence_added','link_added','owner_message','agent_response'
));
ALTER TABLE public.support_request_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_request_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.support_request_runs TO service_role;

CREATE FUNCTION public.start_support_request_run_v1(
  p_request uuid, p_idempotency uuid, p_message text, p_owner uuid,
  p_audit_request uuid, p_ip inet, p_agent text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE parent public.support_requests; saved public.support_request_runs; inserted boolean := false;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_owner) THEN
    RAISE EXCEPTION 'operator_access_denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO parent FROM public.support_requests
    WHERE id = p_request AND expires_at > statement_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF parent.status = 'closed' OR parent.archived_at IS NOT NULL THEN
    RETURN jsonb_build_object('error','request_not_active');
  END IF;
  INSERT INTO public.support_request_runs(request_id,idempotency_key,owner_user_id,owner_message)
    VALUES (p_request,p_idempotency,p_owner,btrim(p_message))
    ON CONFLICT (request_id,idempotency_key) DO NOTHING
    RETURNING * INTO saved;
  inserted := FOUND;
  IF NOT inserted THEN
    SELECT * INTO saved FROM public.support_request_runs
      WHERE request_id = p_request AND idempotency_key = p_idempotency;
    RETURN to_jsonb(saved);
  END IF;
  INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_request,'owner_message','owner','Owner',p_owner,
      jsonb_build_object('run_id',saved.id,'text',saved.owner_message));
  IF parent.status IS DISTINCT FROM 'in_progress' OR parent.waiting_for_actor IS NOT NULL THEN
    UPDATE public.support_requests SET status='in_progress', waiting_for_actor=NULL,
      waiting_for_question=NULL WHERE id=p_request;
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
      VALUES (p_request,'status_changed','owner','Owner',p_owner,
        jsonb_build_object('from',parent.status,'to','in_progress','note','Работа продолжена из чата Support'));
  END IF;
  INSERT INTO public.admin_audit_events
    (operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent,change_details)
    VALUES (p_owner,'support.request.updated','success','support_request',p_request::text,p_audit_request,p_ip,p_agent,
      jsonb_build_object('run_id',saved.id,'event_kind','owner_message'));
  RETURN to_jsonb(saved);
END;
$$;
REVOKE ALL ON FUNCTION public.start_support_request_run_v1(uuid,uuid,text,uuid,uuid,inet,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_support_request_run_v1(uuid,uuid,text,uuid,uuid,inet,text) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_support_request_run_v1(
  p_run uuid,p_started_at timestamptz,p_response text,p_error text DEFAULT NULL,
  p_waiting_actor text DEFAULT NULL,p_waiting_question text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE saved public.support_request_runs; parent public.support_requests;
BEGIN
  IF p_response IS NOT NULL AND (length(btrim(p_response)) NOT BETWEEN 1 AND 12000 OR p_error IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_support_run_result' USING ERRCODE = '22023';
  END IF;
  IF p_response IS NULL AND (p_error IS NULL OR p_error NOT IN ('runner_unavailable','agent_failed','empty_response')) THEN
    RAISE EXCEPTION 'invalid_support_run_result' USING ERRCODE = '22023';
  END IF;
  IF (p_waiting_actor IS NULL) <> (p_waiting_question IS NULL) OR
    (p_waiting_actor IS NOT NULL AND p_waiting_actor NOT IN ('owner','editor','developer','user')) OR
    (p_waiting_question IS NOT NULL AND length(btrim(p_waiting_question)) NOT BETWEEN 1 AND 2000) OR
    (p_response IS NULL AND p_waiting_actor IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_support_waiting_state' USING ERRCODE = '22023';
  END IF;
  UPDATE public.support_request_runs SET
    status=CASE WHEN p_response IS NULL THEN 'failed' ELSE 'completed' END,
    agent_response=p_response,error_code=p_error,completed_at=statement_timestamp()
  WHERE id=p_run AND status='running' AND started_at=p_started_at RETURNING * INTO saved;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO parent FROM public.support_requests WHERE id=saved.request_id FOR UPDATE;
  IF FOUND AND p_response IS NOT NULL THEN
    -- A human may close/archive a request while Codex is running. Keep the
    -- answer as history, but never reopen or replace that deliberate state.
    IF p_waiting_actor IS NOT NULL AND parent.status = 'in_progress' AND parent.archived_at IS NULL
       AND parent.expires_at > statement_timestamp() AND NOT EXISTS (
         SELECT 1 FROM public.support_request_runs next_run WHERE next_run.request_id=saved.request_id
           AND (next_run.created_at,next_run.id) > (saved.created_at,saved.id)) THEN
      UPDATE public.support_requests SET status='waiting_for_reply',waiting_for_actor=p_waiting_actor,
        waiting_for_question=btrim(p_waiting_question) WHERE id=saved.request_id;
      INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
        VALUES (saved.request_id,'status_changed','agent','Support',NULL,
          jsonb_build_object('from','in_progress','to','waiting_for_reply'));
      INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
        VALUES (saved.request_id,'waiting_changed','agent','Support',NULL,
          jsonb_build_object('actor',p_waiting_actor,'question',btrim(p_waiting_question)));
    END IF;
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
      VALUES (saved.request_id,'agent_response','agent','Support',NULL,
        jsonb_build_object('run_id',saved.id,'text',p_response));
  END IF;
  RETURN to_jsonb(saved);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_support_request_run_v1(uuid,timestamptz,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_support_request_run_v1(uuid,timestamptz,text,text,text,text) TO service_role;

COMMIT;
