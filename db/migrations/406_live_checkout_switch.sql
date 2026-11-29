BEGIN;

INSERT INTO private.learner_feature_flags (key) VALUES ('paddle_live_checkout');

CREATE FUNCTION public.read_paddle_live_checkout_enabled_v1(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT private.learner_feature_enabled_v1('paddle_live_checkout', p_user);
$$;

-- Keep the purchase decision and reservation in the same database call.
CREATE FUNCTION public.claim_enabled_paddle_live_checkout_v1(p_user uuid, p_claim uuid, p_plan text, p_price text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN public.read_paddle_live_checkout_enabled_v1(p_user)
    THEN public.claim_paddle_live_checkout(p_user, p_claim, p_plan, p_price)
    ELSE jsonb_build_object('status', 'disabled')
  END;
$$;

REVOKE ALL ON FUNCTION public.read_paddle_live_checkout_enabled_v1(uuid),
  public.claim_enabled_paddle_live_checkout_v1(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.read_paddle_live_checkout_enabled_v1(uuid),
  public.claim_enabled_paddle_live_checkout_v1(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
