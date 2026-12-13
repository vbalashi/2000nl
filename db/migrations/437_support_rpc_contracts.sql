BEGIN;

CREATE OR REPLACE FUNCTION public.start_support_request_run_v1(
  p_request uuid, p_idempotency uuid, p_message text, p_owner uuid,
  p_audit_request uuid, p_ip inet, p_agent text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  parent public.support_requests;
  saved public.support_request_runs;
  message text := btrim(p_message);
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_owner) THEN
    RAISE EXCEPTION 'operator_access_denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO parent FROM public.support_requests
    WHERE id = p_request AND expires_at > statement_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- The request lock serializes starts for this request, including first use of
  -- a key. An already committed turn can be retried after closing the request.
  SELECT * INTO saved FROM public.support_request_runs
    WHERE request_id = p_request AND idempotency_key = p_idempotency;
  IF FOUND THEN
    IF saved.owner_user_id IS DISTINCT FROM p_owner OR saved.owner_message IS DISTINCT FROM message THEN
      RETURN jsonb_build_object('error','idempotency_conflict');
    END IF;
    RETURN to_jsonb(saved);
  END IF;
  IF parent.status = 'closed' OR parent.archived_at IS NOT NULL THEN
    RETURN jsonb_build_object('error','request_not_active');
  END IF;
  INSERT INTO public.support_request_runs(request_id,idempotency_key,owner_user_id,owner_message)
    VALUES (p_request,p_idempotency,p_owner,message)
    RETURNING * INTO saved;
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

CREATE OR REPLACE FUNCTION public.update_support_request_v2(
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
    IF jsonb_typeof(candidate_decision) IS DISTINCT FROM 'object'
      OR current_candidate.id IS NULL
      OR to_jsonb(current_candidate.id) IS DISTINCT FROM candidate_decision->'candidateId'
      OR to_jsonb(current_candidate.revision) IS DISTINCT FROM candidate_decision->'revision'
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

COMMIT;
