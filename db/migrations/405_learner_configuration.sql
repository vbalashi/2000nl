BEGIN;

CREATE TABLE private.new_learner_defaults (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  primary_language text NOT NULL,
  material_preferences jsonb NOT NULL,
  translation_swipe boolean NOT NULL,
  audio_swipe boolean NOT NULL,
  show_question_on_answer boolean NOT NULL,
  offer_language_choice boolean NOT NULL,
  CHECK (public.is_valid_account_material_preferences_v1(material_preferences)),
  CHECK ((material_preferences->'learningLanguages') @> jsonb_build_array(
    jsonb_build_object('code', primary_language, 'paused', false)))
);

INSERT INTO private.new_learner_defaults VALUES (
  true, 'nl',
  '{"schemaVersion":1,"learningLanguages":[{"code":"nl","paused":false},{"code":"en","paused":true}],"disabledDictionaryIds":[]}',
  true, true, false, true
);

CREATE TABLE private.pending_learning_language_choices (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  options jsonb NOT NULL
);

CREATE TABLE private.learner_feature_flags (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{0,63}$'),
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'targeted', 'all'))
);

CREATE TABLE private.learner_feature_groups (
  feature_key text REFERENCES private.learner_feature_flags(key) ON DELETE CASCADE,
  group_id uuid REFERENCES public.dictionary_access_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (feature_key, group_id)
);

CREATE TABLE private.learner_feature_users (
  feature_key text REFERENCES private.learner_feature_flags(key) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (feature_key, user_id)
);

CREATE INDEX learner_feature_groups_group_idx ON private.learner_feature_groups(group_id);
CREATE INDEX learner_feature_users_user_idx ON private.learner_feature_users(user_id);

INSERT INTO private.learner_feature_flags(key) VALUES ('training_question_reminder');

ALTER TABLE private.new_learner_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.pending_learning_language_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.learner_feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.learner_feature_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.learner_feature_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.new_learner_defaults, private.pending_learning_language_choices,
  private.learner_feature_flags, private.learner_feature_groups, private.learner_feature_users
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Call from trusted server-side SQL when a feature has server-side behavior.
CREATE FUNCTION private.learner_feature_enabled_v1(p_feature text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT COALESCE((
    SELECT CASE mode
      WHEN 'all' THEN true
      WHEN 'targeted' THEN
        EXISTS (SELECT 1 FROM private.learner_feature_users u WHERE u.feature_key = p_feature AND u.user_id = p_user)
        OR EXISTS (
          SELECT 1 FROM private.learner_feature_groups g
          JOIN public.dictionary_access_group_members m ON m.group_id = g.group_id
          WHERE g.feature_key = p_feature AND m.user_id = p_user
        )
      ELSE false END
    FROM private.learner_feature_flags WHERE key = p_feature AND p_user IS NOT NULL
  ), false);
$$;
REVOKE ALL ON FUNCTION private.learner_feature_enabled_v1(text, uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE FUNCTION public.read_learner_configuration_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  result jsonb;
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true)
    OR NOT COALESCE(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'trainingQuestionReminder', private.learner_feature_enabled_v1('training_question_reminder', principal),
    'learningLanguageChoices', CASE WHEN s.material_preferences_revision = 0 THEN pending.options END
  ) INTO result
  FROM (SELECT principal AS user_id) p
  LEFT JOIN public.user_settings s USING (user_id)
  LEFT JOIN private.pending_learning_language_choices pending USING (user_id);
  RETURN result;
END;
$$;

CREATE FUNCTION public.choose_initial_learning_languages_v1(p_languages text[]) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  settings public.user_settings%ROWTYPE;
  offered jsonb;
  selected jsonb;
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true)
    OR NOT COALESCE(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO settings FROM public.user_settings WHERE user_id = principal FOR UPDATE;
  IF NOT FOUND OR settings.material_preferences_revision <> 0 THEN RETURN 'superseded'; END IF;
  SELECT options INTO offered FROM private.pending_learning_language_choices WHERE user_id = principal;
  IF NOT FOUND THEN RETURN 'superseded'; END IF;
  IF p_languages IS NULL OR cardinality(p_languages) NOT BETWEEN 1 AND jsonb_array_length(offered)
    OR (SELECT count(DISTINCT code) FROM unnest(p_languages) code) <> cardinality(p_languages)
    OR EXISTS (
      SELECT 1 FROM unnest(p_languages) code
      WHERE NOT offered @> jsonb_build_array(jsonb_build_object('code', code))
    ) THEN
    RAISE EXCEPTION 'invalid learning language selection' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('code', option->>'code', 'paused', NOT (option->>'code' = ANY(p_languages)))
      ORDER BY ordinal)
  INTO selected
  FROM jsonb_array_elements(offered) WITH ORDINALITY AS item(option, ordinal);
  UPDATE public.user_settings
    SET material_preferences = jsonb_set(settings.material_preferences, '{learningLanguages}', selected),
        material_preferences_revision = settings.material_preferences_revision + 1,
        language_code = (SELECT value->>'code' FROM jsonb_array_elements(selected)
                         WHERE value->'paused' = 'false'::jsonb LIMIT 1),
        updated_at = now()
  WHERE user_id = principal;
  DELETE FROM private.pending_learning_language_choices WHERE user_id = principal;
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.read_learner_configuration_v1(),
  public.choose_initial_learning_languages_v1(text[])
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.read_learner_configuration_v1(),
  public.choose_initial_learning_languages_v1(text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_default_user_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE defaults private.new_learner_defaults%ROWTYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM public.admin_operators op WHERE op.email=lower(btrim(NEW.email)) AND op.is_active) THEN RETURN NEW; END IF;
  SELECT * INTO defaults FROM private.new_learner_defaults WHERE singleton;
  IF FOUND THEN
    INSERT INTO public.user_settings(user_id, language_code, material_preferences,
      training_translation_swipe_enabled, training_audio_swipe_enabled, training_show_question_on_answer)
    VALUES (NEW.id, defaults.primary_language, defaults.material_preferences,
      defaults.translation_swipe, defaults.audio_swipe, defaults.show_question_on_answer)
    ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO public.user_settings(user_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  IF NOT FOUND THEN RETURN NEW; END IF;
  BEGIN
    INSERT INTO private.starter_training_initializations(user_id) VALUES(NEW.id);
    IF defaults.offer_language_choice THEN
      INSERT INTO private.pending_learning_language_choices(user_id, options)
      VALUES (NEW.id, defaults.material_preferences->'learningLanguages');
    END IF;
    -- Only record intent here; dictionary checks run after registration commits.
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'starter training initialization failed for new account: %', SQLSTATE;
    BEGIN
      INSERT INTO private.starter_training_initializations(user_id,last_failure) VALUES(NEW.id,'unexpected_error')
      ON CONFLICT(user_id) DO UPDATE SET last_failure='unexpected_error',updated_at=now();
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'starter training pending record failed: %', SQLSTATE;
    END;
  END;
  RETURN NEW;
END;
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;
