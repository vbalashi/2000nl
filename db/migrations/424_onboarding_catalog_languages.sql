BEGIN;

-- Keep the existing RPC for clients that only send starter choices.
CREATE FUNCTION public.choose_initial_learning_languages_v2(p_languages text[], p_added_languages text[])
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  settings public.user_settings%ROWTYPE;
  offered jsonb;
  available jsonb;
  selection jsonb;
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true) OR NOT COALESCE(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;

  SELECT * INTO settings FROM public.user_settings WHERE user_id=principal FOR UPDATE;
  IF NOT FOUND OR settings.material_preferences_revision<>0 THEN RETURN 'superseded'; END IF;
  SELECT options INTO offered FROM private.pending_learning_language_choices WHERE user_id=principal;
  IF NOT FOUND THEN RETURN 'superseded'; END IF;

  available := private.starter_language_offer_v1(principal,offered,settings.language_code);
  IF p_languages IS NULL OR array_ndims(p_languages) IS DISTINCT FROM 1 OR array_lower(p_languages,1)<>1
    OR cardinality(p_languages) NOT BETWEEN 1 AND 100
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

  offered := offered || coalesce((SELECT jsonb_agg(option ORDER BY ordinal)
    FROM jsonb_array_elements(available) WITH ORDINALITY AS item(option,ordinal)
    WHERE NOT offered @> jsonb_build_array(jsonb_build_object('code',option->>'code'))),'[]'::jsonb);
  offered := offered || coalesce((SELECT jsonb_agg(jsonb_build_object('code',code) ORDER BY ordinal)
    FROM unnest(p_added_languages) WITH ORDINALITY AS item(code,ordinal)
    WHERE NOT offered @> jsonb_build_array(jsonb_build_object('code',code))),'[]'::jsonb);

  SELECT jsonb_set(settings.material_preferences,'{learningLanguages}',jsonb_agg(
    jsonb_build_object('code',option->>'code','paused',NOT (option->>'code'=ANY(p_languages))) ORDER BY ordinal))
  INTO selection FROM jsonb_array_elements(offered) WITH ORDINALITY AS item(option,ordinal);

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

NOTIFY pgrst,'reload schema';
COMMIT;
