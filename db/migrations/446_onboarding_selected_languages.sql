BEGIN;

-- Keep the existing RPC for clients that only send starter choices.
CREATE OR REPLACE FUNCTION public.choose_initial_learning_languages_v2(p_languages text[], p_added_languages text[])
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  settings public.user_settings%ROWTYPE;
  offered jsonb;
  available jsonb;
  selection jsonb;
BEGIN
  IF principal IS NULL OR NOT COALESCE(private.api_session_allowed_v1(true),false) OR NOT COALESCE(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;

  SELECT * INTO settings FROM public.user_settings WHERE user_id=principal FOR UPDATE;
  IF NOT FOUND OR settings.material_preferences_revision<>0 THEN RETURN 'superseded'; END IF;
  SELECT options INTO offered FROM private.pending_learning_language_choices WHERE user_id=principal;
  IF NOT FOUND THEN RETURN 'superseded'; END IF;

  available := private.starter_language_offer_v1(principal,offered,settings.language_code);
  IF p_languages IS NULL OR array_ndims(p_languages) IS DISTINCT FROM 1 OR array_lower(p_languages,1)<>1
    OR cardinality(p_languages) <> 1
    OR (SELECT count(DISTINCT code) FROM unnest(p_languages) code)<>cardinality(p_languages)
    OR p_added_languages IS NULL OR coalesce(array_ndims(p_added_languages),1)<>1
    OR (SELECT count(DISTINCT code) FROM unnest(p_added_languages) code)<>cardinality(p_added_languages)
    OR NOT p_added_languages <@ p_languages
    OR EXISTS (SELECT 1 FROM unnest(p_added_languages) code
      WHERE length(code)>35 OR code !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$')
    OR EXISTS (SELECT 1 FROM unnest(p_languages) code
      WHERE NOT code=ANY(p_added_languages) AND NOT available @> jsonb_build_array(jsonb_build_object('code',code))) THEN
    RAISE EXCEPTION 'invalid learning language selection' USING ERRCODE='22023';
  END IF;

  -- The offer is not an enrollment. Persist only choices the learner made,
  -- preserving their order so the first selected language remains primary.
  SELECT jsonb_set(settings.material_preferences, '{learningLanguages}', jsonb_agg(
    jsonb_build_object('code', code, 'paused', false) ORDER BY ordinal))
  INTO selection FROM unnest(p_languages) WITH ORDINALITY AS item(code, ordinal);

  IF NOT coalesce(public.is_valid_account_material_preferences_v1(selection),false) THEN
    RAISE EXCEPTION 'invalid learning language selection' USING ERRCODE='22023';
  END IF;

  UPDATE public.user_settings
  SET material_preferences=selection, material_preferences_revision=material_preferences_revision+1,
    language_code=p_languages[1], updated_at=now()
  WHERE user_id=principal;
  PERFORM private.queue_starter_language_v1(principal,code) FROM unnest(p_languages) code
  WHERE available @> jsonb_build_array(jsonb_build_object('code',code));
  DELETE FROM private.pending_learning_language_choices WHERE user_id=principal;
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.choose_initial_learning_languages_v2(text[],text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.choose_initial_learning_languages_v2(text[],text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.choose_initial_learning_languages_v1(p_languages text[])
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT public.choose_initial_learning_languages_v2(p_languages,ARRAY[]::text[]);
$$;

-- Commit the mandatory setup and the learner's tour decision together.
CREATE FUNCTION public.complete_initial_language_setup_v1(
  p_language text, p_added boolean, p_translation text, p_start_tour boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE result text; principal uuid := auth.uid();
BEGIN
  IF p_language IS NULL OR p_added IS NULL OR p_start_tour IS NULL OR p_translation IS NULL
    OR length(p_translation) > 35 OR p_translation !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$' THEN
    RAISE EXCEPTION 'invalid initial language setup' USING ERRCODE='22023';
  END IF;
  result := public.choose_initial_learning_languages_v2(ARRAY[p_language],
    CASE WHEN p_added THEN ARRAY[p_language] ELSE ARRAY[]::text[] END);
  IF result = 'saved' THEN
    UPDATE public.user_settings SET translation_lang=p_translation,
      preferences=coalesce(preferences,'{}'::jsonb) || jsonb_build_object('onboardingCompleted',NOT p_start_tour, 'onboardingInitialLanguagesChosen',p_start_tour),
      updated_at=now() WHERE user_id=principal;
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_initial_language_setup_v1(text,boolean,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_initial_language_setup_v1(text,boolean,text,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_default_user_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE defaults private.new_learner_defaults%ROWTYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM public.admin_operators op WHERE op.email=lower(btrim(NEW.email)) AND op.is_active) THEN RETURN NEW; END IF;
  SELECT * INTO defaults FROM private.new_learner_defaults WHERE singleton;
  IF FOUND THEN
    INSERT INTO public.user_settings(user_id, language_code, material_preferences,
      training_translation_swipe_enabled, training_audio_swipe_enabled, training_show_question_on_answer)
    VALUES (NEW.id, 'nl', jsonb_set(defaults.material_preferences, '{learningLanguages}',
      '[{"code":"nl","paused":false}]'::jsonb),
      defaults.translation_swipe, defaults.audio_swipe, defaults.show_question_on_answer)
    ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO public.user_settings(user_id, language_code, material_preferences)
    VALUES (NEW.id, 'nl', '{"schemaVersion":1,"learningLanguages":[{"code":"nl","paused":false}],"disabledDictionaryIds":[]}'::jsonb)
    ON CONFLICT DO NOTHING;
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


-- Replaying setup updates this account only, with an optimistic material revision.
CREATE FUNCTION public.restart_language_setup_v1(p_expected_revision integer, p_document jsonb,
  p_language text, p_translation text, p_interface text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE principal uuid := auth.uid(); current_revision integer;
BEGIN
 IF principal IS NULL OR NOT COALESCE(private.api_session_allowed_v1(true),false) OR NOT COALESCE(private.admission_allowed(principal),false) THEN
   RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
 END IF;
 IF p_expected_revision IS NULL OR p_expected_revision < 0 OR p_expected_revision >= 2147483647
   OR NOT coalesce(public.is_valid_account_material_preferences_v1(p_document),false)
   OR p_language IS NULL OR p_translation IS NULL OR p_interface IS NULL
   OR p_language !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
   OR p_translation !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
   OR p_interface !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
   OR length(p_language)>35 OR length(p_translation)>35 OR length(p_interface)>35
   OR (jsonb_array_length(p_document->'learningLanguages') > 0
     AND NOT (p_document->'learningLanguages') @> jsonb_build_array(jsonb_build_object('code',p_language,'paused',false))) THEN
   RAISE EXCEPTION 'invalid language setup' USING ERRCODE='22023';
 END IF;
 SELECT material_preferences_revision INTO current_revision FROM public.user_settings WHERE user_id=principal FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'account settings unavailable' USING ERRCODE='42501'; END IF;
 IF current_revision<>p_expected_revision THEN RETURN 'conflict'; END IF;
 UPDATE public.user_settings SET material_preferences=p_document,
   material_preferences_revision=material_preferences_revision+1, language_code=p_language,
   translation_lang=p_translation, preferences=coalesce(preferences,'{}'::jsonb) || jsonb_build_object('onboardingLanguage',p_interface),
   updated_at=now() WHERE user_id=principal;
 RETURN 'saved';
END; $$;
REVOKE ALL ON FUNCTION public.restart_language_setup_v1(integer,jsonb,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.restart_language_setup_v1(integer,jsonb,text,text,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
