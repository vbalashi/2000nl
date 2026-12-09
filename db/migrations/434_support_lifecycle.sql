BEGIN;

-- Preserve history and existing reads while extending the Support lifecycle.
ALTER TABLE public.support_requests
  DROP CONSTRAINT support_requests_status_check,
  ADD CONSTRAINT support_requests_status_check
    CHECK (status IN ('new', 'in_progress', 'waiting_for_reply', 'parked', 'closed')),
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN waiting_for_actor text,
  ADD COLUMN waiting_for_question text;

ALTER TABLE public.support_requests
  ADD CONSTRAINT support_requests_waiting_check CHECK (
    (status = 'waiting_for_reply') =
      (waiting_for_actor IS NOT NULL AND waiting_for_question IS NOT NULL)
    AND (waiting_for_actor IS NULL) = (waiting_for_question IS NULL)
    AND (waiting_for_actor IS NULL OR waiting_for_actor IN ('owner', 'editor', 'developer', 'user'))
    AND (waiting_for_question IS NULL OR length(btrim(waiting_for_question)) BETWEEN 1 AND 2000)
  ),
  ADD CONSTRAINT support_requests_archive_check CHECK (
    archived_at IS NULL OR status = 'closed'
  );

ALTER TABLE public.support_requests
  ALTER COLUMN expires_at SET DEFAULT (now() + interval '365 days');

-- A newer policy only extends rows still available at the migration boundary.
-- Already expired records remain expired and are never resurrected.
UPDATE public.support_requests
SET expires_at = GREATEST(expires_at, created_at + interval '365 days')
WHERE expires_at > transaction_timestamp();

CREATE TABLE public.support_request_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('draft', 'ready')),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 3000),
  commit_sha text CHECK (commit_sha ~ '^[0-9a-f]{40}$'),
  code_url text CHECK (code_url ~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/blob/[A-Za-z0-9._/-]+$'),
  pr_url text CHECK (pr_url ~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/pull/[1-9][0-9]*$'),
  issue_url text CHECK (issue_url ~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/issues/[1-9][0-9]*$'),
  test_evidence jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(test_evidence) = 'array' AND octet_length(test_evidence::text) <= 12000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  decision text CHECK (decision IN ('accepted', 'rejected')),
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  UNIQUE (request_id, revision),
  UNIQUE (request_id, id),
  CHECK ((decision IS NULL) = (decided_at IS NULL)),
  CHECK (decision IS NULL OR state = 'ready'),
  CHECK (state <> 'ready' OR (
    commit_sha IS NOT NULL
    AND (code_url IS NOT NULL OR pr_url IS NOT NULL OR issue_url IS NOT NULL)
    AND jsonb_array_length(test_evidence) > 0
  ))
);
CREATE INDEX support_request_candidates_latest ON public.support_request_candidates(request_id, revision DESC);

CREATE FUNCTION private.support_candidate_revision_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.id,NEW.request_id,NEW.revision,NEW.state,NEW.summary,NEW.commit_sha,NEW.code_url,NEW.pr_url,
         NEW.issue_url,NEW.test_evidence,NEW.created_by,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.request_id,OLD.revision,OLD.state,OLD.summary,OLD.commit_sha,OLD.code_url,OLD.pr_url,
         OLD.issue_url,OLD.test_evidence,OLD.created_by,OLD.created_at) THEN
    RAISE EXCEPTION 'candidate_revision_is_immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.decision IS NOT NULL AND ROW(NEW.decision,NEW.decided_by,NEW.decided_at)
      IS DISTINCT FROM ROW(OLD.decision,OLD.decided_by,OLD.decided_at) THEN
    RAISE EXCEPTION 'candidate_decision_is_final' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.support_candidate_revision_guard_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER support_candidate_revision_guard
  BEFORE UPDATE ON public.support_request_candidates
  FOR EACH ROW EXECUTE FUNCTION private.support_candidate_revision_guard_v1();

CREATE TABLE public.support_request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN (
    'status_changed', 'waiting_changed', 'archived', 'candidate_revision_created',
    'candidate_accepted', 'candidate_rejected', 'quote_selected', 'evidence_added', 'link_added'
  )),
  actor_role text NOT NULL CHECK (actor_role IN ('owner', 'editor', 'developer', 'user', 'agent', 'system')),
  actor_label text NOT NULL CHECK (length(btrim(actor_label)) BETWEEN 1 AND 80),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 16000),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX support_request_events_latest ON public.support_request_events(request_id, created_at, id);

ALTER TABLE public.support_request_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_request_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_request_candidates, public.support_request_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.support_request_candidates, public.support_request_events TO service_role;

CREATE FUNCTION public.update_support_request_v2(
  p_id uuid, p_patch jsonb, p_actor_role text, p_actor_label text,
  p_operator uuid, p_request uuid, p_ip inet, p_agent text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  previous public.support_requests;
  updated public.support_requests;
  current_candidate public.support_request_candidates;
  saved_candidate public.support_request_candidates;
  candidate_decision jsonb;
  candidate_revision jsonb;
  waiting jsonb;
  requested_status text;
  requested_archive boolean;
  requested_issue text;
  actor_role text := COALESCE(p_actor_role, 'owner');
  actor_label text := COALESCE(NULLIF(btrim(p_actor_label), ''), 'Owner');
  change_details jsonb := '{}'::jsonb;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RAISE EXCEPTION 'operator_access_denied' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object'
    OR p_patch - ARRAY['status','issueUrl','archived','waitingFor','statusNote','candidateRevision','candidateDecision'] <> '{}'::jsonb
    OR actor_role NOT IN ('owner','editor','developer','user','agent','system')
    OR length(actor_label) > 80
    OR (p_patch ? 'statusNote' AND (NOT (p_patch ? 'status') OR length(btrim(p_patch->>'statusNote')) NOT BETWEEN 1 AND 1200))
  THEN
    RETURN jsonb_build_object('error', 'invalid_update');
  END IF;

  SELECT * INTO previous FROM public.support_requests
  WHERE id = p_id AND expires_at > statement_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Compare candidate decisions before making any other change, so a stale
  -- confirmation cannot partially update status or archive state.
  IF p_patch ? 'candidateDecision' THEN
    candidate_decision := p_patch->'candidateDecision';
    SELECT * INTO current_candidate FROM public.support_request_candidates
      WHERE request_id = p_id ORDER BY revision DESC LIMIT 1 FOR UPDATE;
    IF jsonb_typeof(candidate_decision) <> 'object'
      OR current_candidate.id IS NULL
      OR current_candidate.id::text <> candidate_decision->>'candidateId'
      OR current_candidate.revision <> (candidate_decision->>'revision')::integer
      OR current_candidate.state <> 'ready'
      OR current_candidate.decision IS NOT NULL
      OR COALESCE(candidate_decision->>'decision' NOT IN ('accept','reject'), true)
    THEN
      RETURN jsonb_build_object('error', 'stale_candidate');
    END IF;
  END IF;

  IF p_patch ? 'candidateRevision' THEN
    candidate_revision := p_patch->'candidateRevision';
    SELECT * INTO current_candidate FROM public.support_request_candidates
      WHERE request_id = p_id ORDER BY revision DESC LIMIT 1 FOR UPDATE;
    IF jsonb_typeof(candidate_revision) <> 'object'
      OR (candidate_revision->>'expectedRevision')::integer IS DISTINCT FROM current_candidate.revision
      OR (current_candidate.id IS NULL AND candidate_revision->'expectedRevision' <> 'null'::jsonb)
    THEN
      RETURN jsonb_build_object('error', 'stale_candidate');
    END IF;
  END IF;

  requested_status := CASE WHEN p_patch ? 'status' THEN p_patch->>'status' ELSE previous.status END;
  IF COALESCE(requested_status NOT IN ('new','in_progress','waiting_for_reply','parked','closed'), true) THEN
    RETURN jsonb_build_object('error', 'invalid_update');
  END IF;
  IF p_patch ? 'statusNote' AND requested_status = previous.status THEN
    RETURN jsonb_build_object('error', 'status_note_requires_transition');
  END IF;
  IF p_patch ? 'archived' AND jsonb_typeof(p_patch->'archived') <> 'boolean' THEN
    RETURN jsonb_build_object('error', 'invalid_update');
  END IF;
  requested_archive := CASE WHEN p_patch ? 'archived' THEN (p_patch->>'archived')::boolean ELSE previous.archived_at IS NOT NULL END;
  IF requested_archive AND requested_status <> 'closed' THEN
    RETURN jsonb_build_object('error', 'archive_requires_closed');
  END IF;

  waiting := CASE WHEN p_patch ? 'waitingFor' THEN NULLIF(p_patch->'waitingFor','null'::jsonb)
    ELSE CASE WHEN requested_status = 'waiting_for_reply'
      THEN jsonb_build_object('actor', previous.waiting_for_actor, 'question', previous.waiting_for_question)
      ELSE NULL END
    END;
  IF requested_status = 'waiting_for_reply' AND (
    jsonb_typeof(waiting) IS DISTINCT FROM 'object'
    OR waiting->>'actor' NOT IN ('owner','editor','developer','user')
      OR COALESCE(length(btrim(waiting->>'question')) NOT BETWEEN 1 AND 2000, true)
  ) THEN
    RETURN jsonb_build_object('error', 'waiting_details_required');
  END IF;
  IF requested_status <> 'waiting_for_reply' AND waiting IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'waiting_not_allowed');
  END IF;
  IF p_patch ? 'waitingFor' AND requested_status <> 'waiting_for_reply' AND p_patch->'waitingFor' <> 'null'::jsonb THEN
    RETURN jsonb_build_object('error', 'waiting_not_allowed');
  END IF;

  IF p_patch ? 'issueUrl' THEN
    requested_issue := p_patch->>'issueUrl';
    IF requested_issue IS NOT NULL AND requested_issue !~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/issues/[1-9][0-9]*$' THEN
      RETURN jsonb_build_object('error', 'invalid_update');
    END IF;
  ELSE
    requested_issue := previous.issue_url;
  END IF;

  UPDATE public.support_requests
  SET status = requested_status,
      issue_url = requested_issue,
      archived_at = CASE WHEN requested_archive THEN COALESCE(previous.archived_at, statement_timestamp()) ELSE NULL END,
      waiting_for_actor = CASE WHEN requested_status = 'waiting_for_reply' THEN waiting->>'actor' ELSE NULL END,
      waiting_for_question = CASE WHEN requested_status = 'waiting_for_reply' THEN btrim(waiting->>'question') ELSE NULL END
  WHERE id = p_id RETURNING * INTO updated;

  IF previous.status IS DISTINCT FROM updated.status THEN
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_id,'status_changed',actor_role,actor_label,p_operator,
      jsonb_build_object('from',previous.status,'to',updated.status)
        || CASE WHEN p_patch ? 'statusNote' THEN jsonb_build_object('note',btrim(p_patch->>'statusNote')) ELSE '{}'::jsonb END);
  END IF;
  IF previous.issue_url IS DISTINCT FROM updated.issue_url AND updated.issue_url IS NOT NULL THEN
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_id,'link_added',actor_role,actor_label,p_operator,
      jsonb_build_object('label','Issue','url',updated.issue_url));
  END IF;
  IF (previous.waiting_for_actor,previous.waiting_for_question) IS DISTINCT FROM
     (updated.waiting_for_actor,updated.waiting_for_question) THEN
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_id,'waiting_changed',actor_role,actor_label,p_operator,
      jsonb_build_object('actor',updated.waiting_for_actor,'question',updated.waiting_for_question));
  END IF;
  IF previous.archived_at IS DISTINCT FROM updated.archived_at THEN
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_id,'archived',actor_role,actor_label,p_operator,
      jsonb_build_object('archived',updated.archived_at IS NOT NULL,'archived_at',updated.archived_at));
  END IF;

  IF p_patch ? 'candidateRevision' THEN
    INSERT INTO public.support_request_candidates(
      request_id,revision,state,summary,commit_sha,code_url,pr_url,issue_url,test_evidence,created_by
    ) VALUES (
      p_id,COALESCE(current_candidate.revision,0)+1,candidate_revision->>'state',
      btrim(candidate_revision->>'summary'),NULLIF(candidate_revision->>'commitSha',''),
      NULLIF(candidate_revision->>'codeUrl',''),NULLIF(candidate_revision->>'prUrl',''),
      NULLIF(candidate_revision->>'issueUrl',''),COALESCE(candidate_revision->'testEvidence','[]'::jsonb),p_operator
    ) RETURNING * INTO saved_candidate;
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_id,'candidate_revision_created',actor_role,actor_label,p_operator,
      jsonb_build_object('candidate_id',saved_candidate.id,'revision',saved_candidate.revision,
        'state',saved_candidate.state,'summary',saved_candidate.summary,'commit_sha',saved_candidate.commit_sha,
        'code_url',saved_candidate.code_url,'pr_url',saved_candidate.pr_url,'issue_url',saved_candidate.issue_url,
        'test_evidence',saved_candidate.test_evidence));
  END IF;

  IF p_patch ? 'candidateDecision' THEN
    UPDATE public.support_request_candidates
    SET decision = CASE candidate_decision->>'decision' WHEN 'accept' THEN 'accepted' ELSE 'rejected' END,
        decided_by = p_operator, decided_at = statement_timestamp()
    WHERE id = current_candidate.id RETURNING * INTO saved_candidate;
    INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
    VALUES (p_id,CASE saved_candidate.decision WHEN 'accepted' THEN 'candidate_accepted' ELSE 'candidate_rejected' END,
      actor_role,actor_label,p_operator,
      jsonb_build_object('candidate_id',saved_candidate.id,'revision',saved_candidate.revision,'decision',saved_candidate.decision));
  END IF;

  IF (previous.status,previous.issue_url,previous.archived_at,previous.waiting_for_actor,previous.waiting_for_question)
      IS DISTINCT FROM (updated.status,updated.issue_url,updated.archived_at,updated.waiting_for_actor,updated.waiting_for_question)
     OR p_patch ? 'candidateRevision' OR p_patch ? 'candidateDecision'
  THEN
    change_details := jsonb_build_object(
      'before',jsonb_build_object('status',previous.status,'issue_url',previous.issue_url,'archived_at',previous.archived_at),
      'after',jsonb_build_object('status',updated.status,'issue_url',updated.issue_url,'archived_at',updated.archived_at));
    IF p_patch ? 'candidateRevision' THEN
      change_details := change_details || jsonb_build_object('candidate_id',saved_candidate.id,'candidate_revision',saved_candidate.revision,'candidate_state',saved_candidate.state);
    ELSIF p_patch ? 'candidateDecision' THEN
      change_details := change_details || jsonb_build_object('candidate_id',saved_candidate.id,'candidate_revision',saved_candidate.revision,'candidate_decision',saved_candidate.decision);
    END IF;
    INSERT INTO public.admin_audit_events
      (operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent,change_details)
    VALUES (p_operator,'support.request.updated','success','support_request',p_id::text,p_request,p_ip,p_agent,change_details);
  END IF;

  IF p_patch ? 'candidateRevision' THEN
    RETURN jsonb_build_object('item',to_jsonb(updated),'candidate',to_jsonb(saved_candidate));
  ELSIF p_patch ? 'candidateDecision' THEN
    RETURN jsonb_build_object('item',to_jsonb(updated),'candidate',to_jsonb(saved_candidate));
  END IF;
  RETURN jsonb_build_object('item',to_jsonb(updated));
END;
$$;
REVOKE ALL ON FUNCTION public.update_support_request_v2(uuid,jsonb,text,text,uuid,uuid,inet,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_support_request_v2(uuid,jsonb,text,text,uuid,uuid,inet,text) TO service_role;

CREATE OR REPLACE FUNCTION public.update_support_request_v1(
  p_id uuid, p_status text, p_set_issue_url boolean, p_issue_url text,
  p_operator uuid, p_request uuid, p_ip inet, p_agent text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE result jsonb;
BEGIN
  result := public.update_support_request_v2(
    p_id,jsonb_build_object('status',p_status) || CASE WHEN p_set_issue_url THEN jsonb_build_object('issueUrl',p_issue_url) ELSE '{}'::jsonb END,
    'owner','Owner',p_operator,p_request,p_ip,p_agent);
  IF result IS NULL OR result ? 'error' THEN RETURN result; END IF;
  RETURN result->'item';
END;
$$;
REVOKE ALL ON FUNCTION public.update_support_request_v1(uuid,text,boolean,text,uuid,uuid,inet,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_support_request_v1(uuid,text,boolean,text,uuid,uuid,inet,text) TO service_role;

CREATE FUNCTION public.append_support_request_event_v1(
  p_id uuid, p_kind text, p_payload jsonb, p_actor_role text, p_actor_label text,
  p_operator uuid, p_request uuid, p_ip inet, p_agent text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE saved public.support_request_events;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RAISE EXCEPTION 'operator_access_denied' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('quote_selected','evidence_added','link_added')
    OR p_actor_role NOT IN ('owner','editor','developer','user','agent','system')
    OR length(btrim(p_actor_label)) NOT BETWEEN 1 AND 80
    OR jsonb_typeof(p_payload) <> 'object'
  THEN RETURN jsonb_build_object('error','invalid_event'); END IF;

  PERFORM 1 FROM public.support_requests
  WHERE id = p_id AND expires_at > statement_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_kind = 'quote_selected' AND (
    p_payload - ARRAY['quote','source'] <> '{}'::jsonb
    OR length(btrim(p_payload->>'quote')) NOT BETWEEN 1 AND 1200
    OR length(btrim(p_payload->>'source')) NOT BETWEEN 1 AND 100
  ) THEN RETURN jsonb_build_object('error','invalid_event'); END IF;
  IF p_kind = 'link_added' AND (
    p_payload - ARRAY['label','url'] <> '{}'::jsonb
    OR length(btrim(p_payload->>'label')) NOT BETWEEN 1 AND 120
    OR COALESCE(p_payload->>'url','') !~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/(blob/[A-Za-z0-9._/-]+|pull/[1-9][0-9]*|issues/[1-9][0-9]*)$'
  ) THEN RETURN jsonb_build_object('error','invalid_event'); END IF;
  IF p_kind = 'evidence_added' AND (
    p_payload - ARRAY['label','result','url'] <> '{}'::jsonb
    OR length(btrim(p_payload->>'label')) NOT BETWEEN 1 AND 160
    OR length(btrim(p_payload->>'result')) NOT BETWEEN 1 AND 2000
    OR (p_payload ? 'url' AND COALESCE(p_payload->>'url','') !~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/(actions/runs/[1-9][0-9]*|commit/[0-9a-f]{40})$')
  ) THEN RETURN jsonb_build_object('error','invalid_event'); END IF;

  INSERT INTO public.support_request_events(request_id,kind,actor_role,actor_label,actor_user_id,payload)
  VALUES (p_id,p_kind,p_actor_role,btrim(p_actor_label),p_operator,p_payload)
  RETURNING * INTO saved;
  INSERT INTO public.admin_audit_events
    (operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent,change_details)
  VALUES (p_operator,'support.request.updated','success','support_request',p_id::text,p_request,p_ip,p_agent,
    jsonb_build_object('event_id',saved.id,'event_kind',saved.kind));
  RETURN to_jsonb(saved);
END;
$$;
REVOKE ALL ON FUNCTION public.append_support_request_event_v1(uuid,text,jsonb,text,text,uuid,uuid,inet,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_support_request_event_v1(uuid,text,jsonb,text,text,uuid,uuid,inet,text) TO service_role;

COMMIT;
