BEGIN;

ALTER TABLE private.operator_notification_routes
  DROP CONSTRAINT operator_notification_routes_kind_check,
  ADD CONSTRAINT operator_notification_routes_kind_check
    CHECK (kind IN ('admission-request','feedback','deployment','support-request')),
  ADD CONSTRAINT support_notification_topic_required
    CHECK (kind <> 'support-request' OR (topic_id IS NOT NULL AND topic_id > 1 AND chat_id LIKE '-%'));

CREATE UNIQUE INDEX operator_one_active_support_route
  ON private.operator_notification_routes (kind) WHERE kind='support-request' AND enabled;

ALTER TABLE private.operator_notification_events
  DROP CONSTRAINT operator_notification_events_kind_check,
  DROP CONSTRAINT operator_notification_event_payload,
  ADD COLUMN support_request_id uuid REFERENCES public.support_requests(id) ON DELETE CASCADE,
  ADD CONSTRAINT operator_notification_events_kind_check
    CHECK (kind IN ('admission-request','admission-approved','feedback','deployment','support-request')),
  ADD CONSTRAINT operator_notification_event_payload CHECK (
    (kind='feedback' AND feedback_id IS NOT NULL AND admission_email IS NULL AND support_request_id IS NULL
      AND deployment_stage IS NULL AND deployment_run IS NULL AND deployment_values IS NULL)
    OR (kind IN ('admission-request','admission-approved') AND admission_email IS NOT NULL AND feedback_id IS NULL
      AND support_request_id IS NULL AND deployment_stage IS NULL AND deployment_run IS NULL AND deployment_values IS NULL)
    OR (kind='deployment' AND feedback_id IS NULL AND admission_email IS NULL AND support_request_id IS NULL
      AND deployment_stage IS NOT NULL AND deployment_run IS NOT NULL AND deployment_values IS NOT NULL
      AND jsonb_typeof(deployment_values)='object')
    OR (kind='support-request' AND support_request_id IS NOT NULL AND feedback_id IS NULL AND admission_email IS NULL
      AND deployment_stage IS NULL AND deployment_run IS NULL AND deployment_values IS NULL)
  );

CREATE UNIQUE INDEX operator_notification_support_once
  ON private.operator_notification_events (support_request_id) WHERE support_request_id IS NOT NULL;

CREATE FUNCTION private.enqueue_operator_support_request_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM private.operator_notification_routes r
    JOIN private.operator_notification_bots b ON b.id=r.bot_id
    WHERE r.kind='support-request' AND r.enabled AND b.credential_state='ready'
  ) THEN
    INSERT INTO private.operator_notification_events(kind,support_request_id) VALUES ('support-request',NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enqueue_operator_support_request_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER operator_support_request_event AFTER INSERT ON public.support_requests
  FOR EACH ROW EXECUTE FUNCTION private.enqueue_operator_support_request_v1();

CREATE OR REPLACE FUNCTION public.admin_notification_save_route_v1(p_operator uuid,p_request uuid,p_id uuid,p_revision integer,p_bot uuid,p_kind text,p_chat text,p_topic bigint,p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE route private.operator_notification_routes;
BEGIN
 PERFORM private.require_notification_manager_v1(p_operator);
 IF p_request IS NULL OR p_bot IS NULL OR p_kind IS NULL OR p_kind NOT IN ('admission-request','feedback','deployment','support-request')
  OR p_chat IS NULL OR p_chat !~ '^-?[1-9][0-9]{0,19}$'
  OR (p_kind='support-request' AND (p_topic IS NULL OR p_topic<=1 OR p_chat NOT LIKE '-%'))
  OR (p_topic IS NOT NULL AND p_topic NOT BETWEEN 1 AND 9007199254740991) OR p_enabled IS NULL THEN
  RAISE EXCEPTION 'invalid_route' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM private.operator_notification_bots WHERE id=p_bot FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'bot_not_found' USING ERRCODE='22023'; END IF;
 IF p_enabled AND NOT EXISTS(SELECT 1 FROM private.operator_notification_bots WHERE id=p_bot AND credential_state='ready') THEN
  RAISE EXCEPTION 'bot_credential_required' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL THEN
  IF p_revision IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'revision_conflict' USING ERRCODE='40001'; END IF;
  INSERT INTO private.operator_notification_routes(bot_id,kind,chat_id,topic_id,enabled)
   VALUES(p_bot,p_kind,p_chat,p_topic,p_enabled) RETURNING * INTO route;
 ELSE
  UPDATE private.operator_notification_routes SET bot_id=p_bot,kind=p_kind,chat_id=p_chat,topic_id=p_topic,
   enabled=p_enabled,revision=revision+1,updated_at=clock_timestamp() WHERE id=p_id AND revision=p_revision RETURNING * INTO route;
  IF NOT FOUND THEN RAISE EXCEPTION 'revision_conflict' USING ERRCODE='40001'; END IF;
 END IF;
 INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id)
 VALUES(p_operator,'notifications.configuration.updated','success','notification_route',route.id::text,p_request);
 RETURN jsonb_build_object('id',route.id,'botId',route.bot_id,'kind',route.kind,'chatId',route.chat_id,'topicId',route.topic_id,'enabled',route.enabled,'revision',route.revision);
END; $$;

CREATE OR REPLACE FUNCTION private.operator_claim_notification_deliveries(p_limit integer,p_telegram_only boolean) RETURNS SETOF jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'invalid_limit' USING ERRCODE='22023'; END IF;
 UPDATE private.operator_notification_deliveries SET state='failed',lease_id=NULL,lease_until=NULL,finished_at=clock_timestamp()
 WHERE (NOT p_telegram_only OR transport='telegram')
  AND state='leased' AND lease_until<clock_timestamp() AND attempts>=10
  AND (transport='telegram' OR (SELECT enabled FROM private.operator_notification_settings WHERE singleton));
 UPDATE private.operator_notification_deliveries d SET state='cancelled',lease_id=NULL,lease_until=NULL,finished_at=clock_timestamp()
 WHERE (d.state='pending' OR (d.state='leased' AND d.lease_until<clock_timestamp())) AND d.transport='telegram'
 AND NOT EXISTS(SELECT 1 FROM private.operator_notification_routes r JOIN private.operator_notification_bots b ON b.id=d.bot_id
  WHERE r.id=d.route_id AND r.enabled AND r.bot_id=d.bot_id AND b.credential_state='ready' AND b.secret_version=d.secret_version
  AND (r.revision=d.route_revision OR NOT EXISTS(
    SELECT 1 FROM private.operator_notification_events e WHERE e.id=d.event_id AND e.kind='support-request'
  )));
 RETURN QUERY WITH candidates AS (
  SELECT d.id FROM private.operator_notification_deliveries d
  WHERE (NOT p_telegram_only OR d.transport='telegram')
   AND ((d.state='pending' AND d.next_attempt_at<=clock_timestamp()) OR (d.state='leased' AND d.lease_until<clock_timestamp()))
   AND (d.transport='telegram' OR (SELECT enabled FROM private.operator_notification_settings WHERE singleton))
  ORDER BY d.next_attempt_at,d.id FOR UPDATE SKIP LOCKED LIMIT p_limit
 ), claimed AS (
  UPDATE private.operator_notification_deliveries d SET state='leased',lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes',attempts=d.attempts+1
  FROM candidates c WHERE c.id=d.id RETURNING d.*
 ) SELECT jsonb_build_object('id',d.id,'eventId',e.id,'kind',e.kind,'transport',d.transport,'leaseId',d.lease_id,'attempts',d.attempts,
  'botId',d.bot_id,'secretVersion',d.secret_version,'chatId',d.chat_id,'topicId',d.topic_id,'templateBody',t.body,'deploymentStage',e.deployment_stage,'deploymentValues',e.deployment_values,'email',e.admission_email,'feedbackId',e.feedback_id,'supportRequestId',e.support_request_id,
  'admissionStatus',a.status,'emailVerified',coalesce(u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email))=e.admission_email,false))
 FROM claimed d JOIN private.operator_notification_events e ON e.id=d.event_id
 LEFT JOIN private.operator_notification_template_versions t ON t.id=d.template_version
 LEFT JOIN private.admission_requests a ON a.email=e.admission_email LEFT JOIN auth.users u ON u.id=a.user_id;
END; $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
