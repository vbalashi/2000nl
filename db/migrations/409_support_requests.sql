BEGIN;

CREATE TABLE public.support_requests (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 5000),
  diagnostics jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'closed')),
  issue_url text CHECK (issue_url ~ '^https://github[.]com/[[:alnum:]_.-]+/[[:alnum:]_.-]+/issues/[1-9][0-9]*$'),
  attachment_count integer NOT NULL DEFAULT 0 CHECK (attachment_count BETWEEN 0 AND 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '90 days')
);

CREATE TABLE public.support_request_attachments (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES public.support_requests(id) ON DELETE CASCADE,
  object_key text NOT NULL UNIQUE,
  name text NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 10485760)
);
CREATE INDEX support_requests_latest ON public.support_requests (created_at DESC, id DESC);
CREATE INDEX support_requests_status_latest ON public.support_requests (status, created_at DESC, id DESC);
CREATE INDEX support_requests_user ON public.support_requests (user_id);
CREATE INDEX support_requests_expiry ON public.support_requests (expires_at);
CREATE INDEX support_request_attachments_request ON public.support_request_attachments (request_id);

ALTER TABLE public.support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_request_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_requests, public.support_request_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_requests, public.support_request_attachments TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('support-attachments', 'support-attachments', false, 10485760, ARRAY['image/png', 'image/jpeg', 'image/webp']);

CREATE FUNCTION public.submit_support_request_v1(p_id uuid, p_user uuid, p_description text, p_diagnostics jsonb, p_attachments jsonb)
RETURNS uuid
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE saved uuid;
BEGIN
  INSERT INTO public.support_requests (id, user_id, description, diagnostics, attachment_count)
  VALUES (p_id, p_user, p_description, p_diagnostics, jsonb_array_length(p_attachments))
  ON CONFLICT (id) DO NOTHING RETURNING id INTO saved;
  IF saved IS NULL THEN RETURN NULL; END IF;

  INSERT INTO public.support_request_attachments (id, request_id, object_key, name, size)
  SELECT attachment.id, saved, attachment.object_key, attachment.name, attachment.size
  FROM jsonb_to_recordset(p_attachments) AS attachment(id uuid, object_key text, name text, size integer);
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_support_request_v1(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_support_request_v1(uuid, uuid, text, jsonb, jsonb) TO service_role;

ALTER TABLE public.admin_audit_events DROP CONSTRAINT admin_audit_events_action_allowed;
ALTER TABLE public.admin_audit_events ADD CONSTRAINT admin_audit_events_action_allowed CHECK (
  action = ANY (ARRAY[
    'auth.sign_in','auth.sign_in_denied','auth.sign_out','access.denied',
    'dictionary.registry.read','dictionary.metadata.read','dictionary.content.read',
    'dictionary.publication.updated','dictionary.audience.updated','audit.journal.read',
    'user.registry.read','user.profile.read','admission.approve','admission.reject',
    'admission.revoke','admission.invite','admission.mode','admission.auto_approve',
    'feedback.registry.read','feedback.detail.read','operator.permissions.updated',
    'notifications.configuration.read','notifications.configuration.updated','user.access.read',
    'user.activity.read','user.testers.added','user.testers.removed',
    'user.group.added','user.group.removed','user.allowance.granted','user.premium.granted',
    'learner.configuration.read','learner.defaults.updated','learner.feature.updated','user.qa.removed','support.request.updated'
  ]::text[])
);


CREATE FUNCTION public.update_support_request_v1(
  p_id uuid, p_status text, p_set_issue_url boolean, p_issue_url text,
  p_operator uuid, p_request uuid, p_ip inet, p_agent text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  previous public.support_requests;
  updated public.support_requests;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RAISE EXCEPTION 'operator_access_denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO previous FROM public.support_requests
  WHERE id = p_id AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.support_requests
  SET status = p_status, issue_url = CASE WHEN p_set_issue_url THEN p_issue_url ELSE issue_url END
  WHERE id = p_id RETURNING * INTO updated;
  IF (previous.status, previous.issue_url) IS NOT DISTINCT FROM (updated.status, updated.issue_url) THEN
    RETURN to_jsonb(updated);
  END IF;
  INSERT INTO public.admin_audit_events
    (operator_user_id, action, outcome, target_type, target_id, request_id, client_ip, user_agent, change_details)
  VALUES (p_operator, 'support.request.updated', 'success', 'support_request', p_id::text, p_request, p_ip, p_agent,
    jsonb_build_object(
      'before', jsonb_build_object('status', previous.status, 'issue_url', previous.issue_url),
      'after', jsonb_build_object('status', updated.status, 'issue_url', updated.issue_url)
    ));
  RETURN to_jsonb(updated);
END;
$$;
REVOKE ALL ON FUNCTION public.update_support_request_v1(uuid, text, boolean, text, uuid, uuid, inet, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_support_request_v1(uuid, text, boolean, text, uuid, uuid, inet, text) TO service_role;

CREATE TABLE public.support_dictation_quota (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  period_start timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 5)
);
ALTER TABLE public.support_dictation_quota ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_dictation_quota FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.support_dictation_quota TO service_role;

CREATE FUNCTION public.reserve_support_dictation_v1(p_user uuid)
RETURNS boolean
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.support_dictation_quota AS quota (user_id) VALUES (p_user)
  ON CONFLICT (user_id) DO UPDATE
  SET period_start = CASE WHEN quota.period_start <= now() - interval '24 hours' THEN now() ELSE quota.period_start END,
      attempts = CASE WHEN quota.period_start <= now() - interval '24 hours' THEN 1 ELSE quota.attempts + 1 END
  WHERE quota.period_start <= now() - interval '24 hours' OR quota.attempts < 5;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_support_dictation_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_support_dictation_v1(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
