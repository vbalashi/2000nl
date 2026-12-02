BEGIN;

-- A delayed first visit must preserve an explicit language choice from another device.
CREATE FUNCTION public.save_onboarding_preferences_v1(
  p_user_id uuid,
  p_language text DEFAULT NULL,
  p_completed boolean DEFAULT NULL,
  p_language_if_unset boolean DEFAULT false
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  patch jsonb;
  saved_language text;
BEGIN
  IF principal IS NULL OR principal IS DISTINCT FROM p_user_id
    OR NOT coalesce(private.api_session_allowed_v1(true), false)
    OR NOT coalesce(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF (p_language IS NULL AND p_completed IS NULL)
    OR (p_language IS NOT NULL AND (length(p_language) > 35 OR p_language !~ '^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$')) THEN
    RAISE EXCEPTION 'invalid onboarding preference' USING ERRCODE = '22023';
  END IF;
  patch := jsonb_strip_nulls(jsonb_build_object('onboardingLanguage', p_language, 'onboardingCompleted', p_completed));
  INSERT INTO public.user_settings AS settings (user_id, preferences)
    VALUES (principal, patch)
    ON CONFLICT (user_id) DO UPDATE SET preferences =
      coalesce(settings.preferences, '{}'::jsonb) ||
      CASE WHEN p_language_if_unset AND settings.preferences->>'onboardingLanguage' IS NOT NULL
        THEN excluded.preferences - 'onboardingLanguage' ELSE excluded.preferences END
    RETURNING preferences->>'onboardingLanguage' INTO saved_language;
  RETURN saved_language;
END;
$$;

REVOKE ALL ON FUNCTION public.save_onboarding_preferences_v1(uuid,text,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_onboarding_preferences_v1(uuid,text,boolean,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
