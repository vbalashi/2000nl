BEGIN;

CREATE OR REPLACE FUNCTION public.admin_assistant_allowances_v1(p_operator uuid,p_user uuid,p_request uuid,p_allow_sandbox boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  snapshot jsonb;
  live_access jsonb;
  sandbox_access jsonb;
  premium_sources jsonb;
BEGIN
  PERFORM 1 FROM public.admin_operators
  WHERE user_id=p_operator AND is_active AND 'users.read'=ANY(permissions) FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','forbidden'); END IF;
  IF p_request IS NULL OR p_user IS NULL THEN RETURN jsonb_build_object('error','invalid_request'); END IF;
  PERFORM 1 FROM auth.users WHERE id=p_user FOR KEY SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
  INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id)
  VALUES(p_operator,'user.access.read','success','user_profile',p_user::text,p_request);

  snapshot := private.read_assistant_allowances_v1(p_user,p_allow_sandbox,statement_timestamp());
  live_access := private.paddle_live_access_v1(p_user);
  IF p_allow_sandbox IS TRUE THEN
    sandbox_access := private.paddle_sandbox_access_v1(p_user);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source',source,'validUntil',valid_until) ORDER BY source),'[]'::jsonb)
  INTO premium_sources
  FROM (
    SELECT CASE subscription_tier WHEN 'admin' THEN 'admin' ELSE 'legacy' END AS source,
      NULL::text AS valid_until
    FROM public.user_settings WHERE user_id=p_user AND subscription_tier IN ('premium','admin')
    UNION ALL SELECT 'manual', snapshot->>'manualUntil' WHERE snapshot->>'manualUntil' IS NOT NULL
    UNION ALL SELECT 'paddle_live', live_access->>'validUntil' WHERE live_access->'active'='true'::jsonb
    UNION ALL SELECT 'paddle_sandbox', sandbox_access->>'validUntil' WHERE sandbox_access->'active'='true'::jsonb
  ) sources;

  RETURN snapshot || jsonb_build_object('premiumSources',premium_sources) || jsonb_build_object('groups',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id),'[]'::jsonb)
         FROM public.dictionary_access_groups));
END;
$$;

COMMIT;
