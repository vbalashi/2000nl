BEGIN;

CREATE TABLE private.paddle_checkout_routing (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  route text NOT NULL CHECK (route IN ('app', 'website')),
  revision bigint NOT NULL DEFAULT 0
);
ALTER TABLE private.paddle_checkout_routing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.paddle_checkout_routing FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO private.paddle_checkout_routing (route) VALUES ('app');

CREATE FUNCTION public.read_paddle_checkout_route_v1()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT route FROM private.paddle_checkout_routing WHERE singleton;
$$;

CREATE FUNCTION public.admin_paddle_checkout_route_v1(
  p_operator uuid, p_request uuid, p_ip inet, p_agent text,
  p_route text DEFAULT NULL, p_revision text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  current_route text;
  current_revision bigint;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;

  IF p_route IS NULL AND p_revision IS NULL THEN
    SELECT route, revision INTO STRICT current_route, current_revision
      FROM private.paddle_checkout_routing WHERE singleton;
  ELSE
    IF p_route IS NULL OR p_route NOT IN ('app','website')
       OR p_revision IS NULL OR p_revision !~ '^[0-9]{1,19}$' THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    SELECT route, revision INTO STRICT current_route, current_revision
      FROM private.paddle_checkout_routing WHERE singleton FOR UPDATE;
    IF current_revision::text <> p_revision THEN
      RETURN jsonb_build_object('error','stale_revision');
    END IF;
    IF current_route <> p_route THEN
      UPDATE private.paddle_checkout_routing SET route=p_route, revision=revision+1
        WHERE singleton RETURNING revision INTO current_revision;
      INSERT INTO public.admin_audit_events
        (operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent,change_details)
        VALUES (p_operator,'learner.feature.updated','success','learner_configuration',
          'paddle_checkout_route',p_request,p_ip,p_agent,
          jsonb_build_object('before', current_route, 'after', p_route));
      current_route := p_route;
    END IF;
  END IF;
  RETURN jsonb_build_object('route', current_route, 'revision', current_revision::text);
END;
$$;

REVOKE ALL ON FUNCTION public.read_paddle_checkout_route_v1(),
  public.admin_paddle_checkout_route_v1(uuid,uuid,inet,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_paddle_checkout_route_v1(),
  public.admin_paddle_checkout_route_v1(uuid,uuid,inet,text,text,text) TO service_role;

COMMIT;
