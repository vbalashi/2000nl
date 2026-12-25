BEGIN;

CREATE TABLE private.access_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  commercial_enabled boolean NOT NULL DEFAULT false,
  guests_enabled boolean NOT NULL DEFAULT false,
  game_daily_limit integer DEFAULT 20 CHECK (game_daily_limit > 0),
  daily_limit integer DEFAULT 20 CHECK (daily_limit > 0),
  version bigint NOT NULL DEFAULT 1
);
INSERT INTO private.access_policy DEFAULT VALUES;

CREATE TABLE private.access_policy_history (
  version bigint PRIMARY KEY,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL CHECK (length(btrim(actor)) BETWEEN 1 AND 200),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  policy jsonb NOT NULL
);
ALTER TABLE private.access_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.access_policy_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.access_policy, private.access_policy_history
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE FUNCTION public.get_access_policy()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'commercialEnabled', commercial_enabled, 'guestsEnabled', guests_enabled,
    'gameDailyLimit', game_daily_limit, 'dailyLimit', daily_limit, 'version', version
  ) INTO STRICT result FROM private.access_policy WHERE singleton;
  RETURN result;
END;
$$;

INSERT INTO private.access_policy_history(version, actor, reason, policy)
VALUES (1, session_user, 'initial policy', public.get_access_policy());

-- Partial updates serialize on one row. An explicit null suspends the daily cap.
CREATE FUNCTION public.set_access_policy(p_patch jsonb, p_reason text, p_actor text DEFAULT session_user)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE result jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb
     OR p_patch - ARRAY['commercialEnabled','guestsEnabled','dailyLimit','gameDailyLimit'] <> '{}'::jsonb
     OR jsonb_typeof(p_patch->'commercialEnabled') <> 'boolean'
     OR jsonb_typeof(p_patch->'guestsEnabled') <> 'boolean'
     OR jsonb_typeof(p_patch->'gameDailyLimit') NOT IN ('number','null')
     OR jsonb_typeof(p_patch->'dailyLimit') NOT IN ('number','null') THEN
    RAISE EXCEPTION 'invalid_access_policy' USING ERRCODE='22023';
  END IF;
  UPDATE private.access_policy SET
    commercial_enabled = coalesce((p_patch->>'commercialEnabled')::boolean, commercial_enabled),
    guests_enabled = coalesce((p_patch->>'guestsEnabled')::boolean, guests_enabled),
    game_daily_limit = CASE WHEN p_patch ? 'gameDailyLimit' THEN (p_patch->>'gameDailyLimit')::integer ELSE game_daily_limit END,
    daily_limit = CASE WHEN p_patch ? 'dailyLimit' THEN (p_patch->>'dailyLimit')::integer ELSE daily_limit END,
    version = version + 1
  WHERE singleton;
  result := public.get_access_policy();
  INSERT INTO private.access_policy_history(version, actor, reason, policy)
  VALUES ((result->>'version')::bigint, p_actor, p_reason, result);
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_access_policy(), public.set_access_policy(jsonb,text,text)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.get_access_policy(), public.set_access_policy(jsonb,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
