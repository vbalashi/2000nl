BEGIN;

CREATE FUNCTION public.read_training_start_generation(p_user_id uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(
    (SELECT generation FROM public.training_active_runs WHERE user_id = p_user_id), 0
  );
END;
$$;

CREATE FUNCTION private.guard_training_start_generation(
  p_user_id uuid, p_request_id uuid, p_expected_run_generation bigint, p_is_exercise boolean
) RETURNS void
LANGUAGE plpgsql
SET search_path TO pg_catalog, pg_temp
AS $$
DECLARE
  v_generation bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('training-active-run:' || p_user_id::text));

  -- The existing Start validates the receipt's request hash and returns the
  -- original run. Replaying a receipt must work after any later replacement.
  IF (CASE WHEN p_is_exercise THEN EXISTS (
    SELECT 1 FROM public.training_exercise_run_start_receipts
    WHERE user_id = p_user_id AND request_id = p_request_id
  ) ELSE EXISTS (
    SELECT 1 FROM public.training_run_start_receipts
    WHERE user_id = p_user_id AND request_id = p_request_id
  ) END) THEN
    RETURN;
  END IF;

  IF p_expected_run_generation IS NULL OR p_expected_run_generation < 0 THEN
    RAISE EXCEPTION 'invalid_training_start_generation' USING ERRCODE = '22023';
  END IF;

  SELECT generation INTO v_generation
  FROM public.training_active_runs
  WHERE user_id = p_user_id;

  IF COALESCE(v_generation, 0) <> p_expected_run_generation THEN
    RAISE EXCEPTION 'training_session_superseded' USING ERRCODE = 'PT409';
  END IF;
END;
$$;

CREATE FUNCTION public.start_training_session(
  p_user_id uuid, p_card_type_ids text[], p_list_id uuid, p_list_type text,
  p_card_filter text, p_training_filter jsonb, p_session_size text,
  p_request_id uuid, p_new_review_ratio integer, p_expected_run_generation bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM private.guard_training_start_generation(
    p_user_id, p_request_id, p_expected_run_generation, false
  );
  RETURN public.start_training_session(
    p_user_id, p_card_type_ids, p_list_id, p_list_type, p_card_filter,
    p_training_filter, p_session_size, p_request_id, p_new_review_ratio
  );
END;
$$;

CREATE FUNCTION public.start_platform_v2_idiom_training_session(
  p_user_id uuid, p_direction text, p_session_size text, p_request_id uuid,
  p_list_id uuid, p_list_type text, p_card_filter text, p_training_filter jsonb,
  p_new_review_ratio integer, p_expected_run_generation bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM private.guard_training_start_generation(
    p_user_id, p_request_id, p_expected_run_generation, true
  );
  RETURN public.start_platform_v2_idiom_training_session(
    p_user_id, p_direction, p_session_size, p_request_id, p_list_id, p_list_type,
    p_card_filter, p_training_filter, p_new_review_ratio
  );
END;
$$;

CREATE FUNCTION public.start_platform_v2_translation_training_session_scoped(
  p_user_id uuid, p_session_size text, p_request_id uuid, p_list_id uuid,
  p_list_type text, p_card_filter text, p_training_filter jsonb,
  p_new_review_ratio integer, p_expected_run_generation bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM private.guard_training_start_generation(
    p_user_id, p_request_id, p_expected_run_generation, true
  );
  RETURN public.start_platform_v2_translation_training_session_scoped(
    p_user_id, p_session_size, p_request_id, p_list_id, p_list_type,
    p_card_filter, p_training_filter, p_new_review_ratio
  );
END;
$$;

REVOKE ALL ON FUNCTION private.guard_training_start_generation(uuid, uuid, bigint, boolean)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
REVOKE ALL ON FUNCTION public.read_training_start_generation(uuid),
  public.start_training_session(uuid, text[], uuid, text, text, jsonb, text, uuid, integer, bigint),
  public.start_platform_v2_idiom_training_session(uuid, text, text, uuid, uuid, text, text, jsonb, integer, bigint),
  public.start_platform_v2_translation_training_session_scoped(uuid, text, uuid, uuid, text, text, jsonb, integer, bigint)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.read_training_start_generation(uuid),
  public.start_training_session(uuid, text[], uuid, text, text, jsonb, text, uuid, integer, bigint),
  public.start_platform_v2_idiom_training_session(uuid, text, text, uuid, uuid, text, text, jsonb, integer, bigint),
  public.start_platform_v2_translation_training_session_scoped(uuid, text, uuid, uuid, text, text, jsonb, integer, bigint)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
