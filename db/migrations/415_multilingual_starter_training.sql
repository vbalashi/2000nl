BEGIN;

-- Keep the existing Dutch registry row so installations can keep configuring it.
CREATE TABLE private.starter_training_languages (
  language_code text PRIMARY KEY CHECK (language_code <> 'nl' AND length(language_code) <= 35
    AND language_code ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'),
  dictionary_id uuid NOT NULL UNIQUE REFERENCES public.dictionaries(id),
  collection_id uuid NOT NULL UNIQUE REFERENCES public.word_lists(id)
);
CREATE TABLE private.starter_training_language_initializations (
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  language_code text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','complete','superseded')),
  last_failure text,
  training_id text,
  PRIMARY KEY (user_id, language_code)
);
ALTER TABLE private.starter_training_languages ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.starter_training_language_initializations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.starter_training_languages, private.starter_training_language_initializations
  FROM PUBLIC, anon, authenticated, service_role;
-- A previously created or deliberately superseded Dutch starter stays terminal, including after deletion.
INSERT INTO private.starter_training_language_initializations(user_id, language_code, status)
SELECT user_id, 'nl', status FROM private.starter_training_initializations WHERE status <> 'pending';

CREATE VIEW private.starter_training_bindings_v1 AS
  SELECT 'nl'::text language_code, dictionary_id, collection_id
  FROM private.starter_training_config WHERE singleton
  UNION ALL
  SELECT language_code, dictionary_id, collection_id FROM private.starter_training_languages;
REVOKE ALL ON private.starter_training_bindings_v1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.starter_training_catalog_v1(p_user uuid)
RETURNS TABLE(language_code text, dictionary_id uuid, collection_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT b.language_code, b.dictionary_id, b.collection_id
  FROM private.starter_training_bindings_v1 b
  JOIN public.dictionaries d ON d.id=b.dictionary_id AND d.language_code=b.language_code
  JOIN public.word_lists l ON l.id=b.collection_id AND l.language_code=b.language_code
  WHERE d.kind='curated' AND d.publication_state='general' AND COALESCE(d.minimum_subscription_tier,'free')='free'
    AND public.can_access_dictionary(p_user,d.id,'read') AND private.curated_collection_in_catalog_v1(p_user,l.id)
    AND EXISTS (SELECT 1 FROM public.word_list_items i WHERE i.list_id=l.id
      AND NOT EXISTS (SELECT 1 FROM private.unrenderable_ordinary_direct_entries_v1 u WHERE u.entry_id=i.word_id))
    AND NOT EXISTS (SELECT 1 FROM public.word_list_items i
      LEFT JOIN private.active_word_entries e ON e.id=i.word_id
      WHERE i.list_id=l.id AND (e.dictionary_id IS DISTINCT FROM d.id OR e.language_code IS DISTINCT FROM b.language_code))
$$;

-- Evaluate the signed-up offer against the current published material. Self-hosted
-- installations with no starter dictionaries can still onboard into their own catalog.
CREATE FUNCTION private.starter_language_offer_v1(p_user uuid, p_options jsonb, p_primary text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH catalog AS MATERIALIZED (SELECT * FROM private.starter_training_catalog_v1(p_user)),
  choices AS (
    SELECT option, ordinal, c.language_code IS NOT NULL AS ready
    FROM jsonb_array_elements(p_options) WITH ORDINALITY AS item(option, ordinal)
    LEFT JOIN catalog c ON c.language_code=option->>'code'
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM private.starter_training_bindings_v1
      WHERE collection_id IS NOT NULL OR dictionary_id IS NOT NULL) THEN
      (SELECT jsonb_agg(option ORDER BY (option->>'code'=p_primary) DESC,ordinal) FROM choices)
    ELSE coalesce(
      (SELECT jsonb_agg(option ORDER BY (option->>'code'=p_primary) DESC,ordinal) FROM choices WHERE ready),
      -- A signup snapshot can predate every currently published pack. In that case
      -- offer qualified languages from the current operator configuration.
      (SELECT jsonb_agg(option ORDER BY (option->>'code'=d.primary_language) DESC,ordinal)
        FROM private.new_learner_defaults d CROSS JOIN LATERAL
          jsonb_array_elements(d.material_preferences->'learningLanguages') WITH ORDINALITY AS item(option,ordinal)
        JOIN catalog c ON c.language_code=option->>'code' WHERE d.singleton),
      '[]'::jsonb) END
$$;

CREATE FUNCTION private.queue_starter_language_v1(p_user uuid, p_language text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog AS $$
  INSERT INTO private.starter_training_language_initializations(user_id,language_code)
  SELECT p_user, b.language_code FROM private.starter_training_bindings_v1 b
  WHERE b.language_code=p_language AND b.collection_id IS NOT NULL
  ON CONFLICT DO NOTHING
$$;

CREATE OR REPLACE FUNCTION public.read_learner_configuration_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE principal uuid := auth.uid();
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true) OR NOT COALESCE(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object(
    'trainingQuestionReminder',private.learner_feature_enabled_v1('training_question_reminder',principal),
    'learningLanguageChoices',(SELECT private.starter_language_offer_v1(principal,p.options,s.language_code)
      FROM private.pending_learning_language_choices p JOIN public.user_settings s USING(user_id)
      WHERE p.user_id=principal AND s.material_preferences_revision=0));
END;
$$;

CREATE OR REPLACE FUNCTION public.choose_initial_learning_languages_v1(p_languages text[]) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE principal uuid := auth.uid(); settings public.user_settings%ROWTYPE; offered jsonb; available jsonb; selected jsonb;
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
    OR cardinality(p_languages) NOT BETWEEN 1 AND jsonb_array_length(available)
    OR (SELECT count(DISTINCT code) FROM unnest(p_languages) code)<>cardinality(p_languages)
    OR EXISTS (SELECT 1 FROM unnest(p_languages) code WHERE NOT available @> jsonb_build_array(jsonb_build_object('code',code))) THEN
    RAISE EXCEPTION 'invalid learning language selection' USING ERRCODE='22023';
  END IF;
  offered := offered || coalesce((SELECT jsonb_agg(option ORDER BY ordinal)
    FROM jsonb_array_elements(available) WITH ORDINALITY AS item(option,ordinal)
    WHERE NOT offered @> jsonb_build_array(jsonb_build_object('code',option->>'code'))),'[]'::jsonb);
  SELECT jsonb_agg(jsonb_build_object('code',option->>'code','paused',NOT (option->>'code'=ANY(p_languages))) ORDER BY ordinal)
  INTO selected FROM jsonb_array_elements(offered) WITH ORDINALITY AS item(option,ordinal);
  UPDATE public.user_settings SET material_preferences=jsonb_set(settings.material_preferences,'{learningLanguages}',selected),
    material_preferences_revision=material_preferences_revision+1, language_code=p_languages[1], updated_at=now()
    WHERE user_id=principal;
  PERFORM private.queue_starter_language_v1(principal,code) FROM unnest(p_languages) code;
  DELETE FROM private.pending_learning_language_choices WHERE user_id=principal;
  RETURN 'saved';
END;
$$;

-- Enabling a previously paused language or changing the account's primary language
-- is an explicit selection. Ordinary page loads and unchanged preferences enqueue nothing.
CREATE FUNCTION private.on_starter_language_change_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.language_code IS DISTINCT FROM OLD.language_code THEN
    PERFORM private.queue_starter_language_v1(NEW.user_id,NEW.language_code);
  END IF;
  IF NEW.material_preferences IS DISTINCT FROM OLD.material_preferences THEN
    DELETE FROM private.starter_training_language_initializations j
    WHERE j.user_id=NEW.user_id AND j.status='pending'
      AND (OLD.material_preferences->'learningLanguages') @> jsonb_build_array(jsonb_build_object('code',j.language_code,'paused',false))
      AND NOT coalesce((NEW.material_preferences->'learningLanguages') @> jsonb_build_array(jsonb_build_object('code',j.language_code,'paused',false)),false);
    PERFORM private.queue_starter_language_v1(NEW.user_id, option->>'code')
    FROM jsonb_array_elements(NEW.material_preferences->'learningLanguages') option
    WHERE jsonb_array_length(OLD.material_preferences->'learningLanguages')>0
      AND option->'paused'='false'::jsonb AND NOT COALESCE((OLD.material_preferences->'learningLanguages') @> jsonb_build_array(option),false);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER starter_language_changed AFTER UPDATE OF material_preferences, language_code ON public.user_settings
FOR EACH ROW EXECUTE FUNCTION private.on_starter_language_change_v1();

-- A training picker can select an enabled language independently of the account's primary.
CREATE FUNCTION public.select_starter_training_language_v1(p_language text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE principal uuid := auth.uid(); settings public.user_settings%ROWTYPE; result text;
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true) OR NOT COALESCE(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT * INTO settings FROM public.user_settings WHERE user_id=principal FOR UPDATE;
  IF NOT FOUND OR (settings.material_preferences_revision=0 AND EXISTS
    (SELECT 1 FROM private.pending_learning_language_choices WHERE user_id=principal))
    OR (jsonb_array_length(settings.material_preferences->'learningLanguages')>0 AND NOT ((settings.material_preferences->'learningLanguages')
      @> jsonb_build_array(jsonb_build_object('code',p_language,'paused',false)))) THEN RETURN 'not_applicable'; END IF;
  IF NOT EXISTS (SELECT 1 FROM private.starter_training_catalog_v1(principal) c WHERE c.language_code=p_language) THEN
    RETURN 'not_applicable';
  END IF;
  PERFORM private.queue_starter_language_v1(principal,p_language);
  SELECT status INTO result FROM private.starter_training_language_initializations
    WHERE user_id=principal AND language_code=p_language;
  RETURN COALESCE(result,'not_applicable');
END;
$$;

CREATE OR REPLACE FUNCTION private.initialize_starter_training_v1(p_user_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE settings public.user_settings%ROWTYPE; first_state private.starter_training_initializations%ROWTYPE;
  primary_job private.starter_training_language_initializations%ROWTYPE; job record; binding record; failure text; training_id text; recipe jsonb; doc jsonb; result text;
BEGIN
  -- Same ordering as regular setup saves, language activation and welcome confirmation.
  SELECT * INTO settings FROM public.user_settings WHERE user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_applicable'; END IF;
  SELECT * INTO first_state FROM private.starter_training_initializations WHERE user_id=p_user_id FOR UPDATE;
  IF settings.material_preferences_revision=0 AND EXISTS
    (SELECT 1 FROM private.pending_learning_language_choices WHERE user_id=p_user_id) THEN RETURN 'pending'; END IF;
  IF first_state.status='pending' THEN
    -- Before explicit language choice was introduced, a personal setup superseded a pending signup default.
    IF settings.training_setups_revision>0 AND NOT EXISTS (SELECT 1 FROM private.starter_training_language_initializations WHERE user_id=p_user_id) THEN
      UPDATE private.starter_training_initializations SET status='superseded',last_failure=NULL,updated_at=now() WHERE user_id=p_user_id;
      RETURN 'superseded';
    END IF;
    IF EXISTS (SELECT 1 FROM private.starter_training_bindings_v1 b WHERE b.language_code=settings.language_code
        AND (b.dictionary_id IS NOT NULL OR b.collection_id IS NOT NULL))
      OR (settings.language_code='nl' AND settings.material_preferences_revision=0) THEN
      INSERT INTO private.starter_training_language_initializations(user_id,language_code) VALUES(p_user_id,settings.language_code)
        ON CONFLICT DO NOTHING;
    ELSE
      UPDATE private.starter_training_initializations SET status='superseded',last_failure=NULL,updated_at=now() WHERE user_id=p_user_id;
    END IF;
  END IF;
  doc := settings.training_setups;
  FOR job IN SELECT language_code FROM private.starter_training_language_initializations
    WHERE user_id=p_user_id AND status='pending' ORDER BY (language_code=settings.language_code) DESC,language_code LOOP
    SELECT b.*,d.id AS usable_dictionary INTO binding FROM private.starter_training_bindings_v1 b
      LEFT JOIN public.dictionaries d ON d.id=b.dictionary_id AND d.language_code=b.language_code
        AND d.kind='curated' AND d.publication_state='general' AND COALESCE(d.minimum_subscription_tier,'free')='free'
        AND public.can_access_dictionary(p_user_id,d.id,'read')
      WHERE b.language_code=job.language_code;
    failure := NULL;
    IF binding.usable_dictionary IS NULL THEN failure := 'primary_dictionary_unavailable';
    ELSIF NOT EXISTS (SELECT 1 FROM public.word_lists l WHERE l.id=binding.collection_id AND l.language_code=job.language_code AND private.curated_collection_in_catalog_v1(p_user_id,l.id))
      OR NOT EXISTS (SELECT 1 FROM public.word_list_items i WHERE i.list_id=binding.collection_id)
      OR EXISTS (SELECT 1 FROM public.word_list_items i LEFT JOIN private.active_word_entries e ON e.id=i.word_id
        WHERE i.list_id=binding.collection_id AND (e.dictionary_id IS DISTINCT FROM binding.dictionary_id OR e.language_code IS DISTINCT FROM job.language_code))
      THEN failure := 'starter_collection_unavailable';
    ELSIF NOT EXISTS (SELECT 1 FROM private.training_recipe_eligible_cards_v1(p_user_id,ARRAY['word-to-definition'],
      binding.collection_id,'curated','both','auto',ARRAY[]::uuid[],ARRAY[]::text[],'{}'::jsonb,false,false)) THEN
      failure := 'starter_cards_unavailable';
    END IF;
    IF failure IS NULL THEN
      training_id := gen_random_uuid()::text;
      recipe := jsonb_build_object('id',training_id,'name','Dilum 100','languageCode',job.language_code,
        'draft',jsonb_build_object('family','meaning','scenarioId','understanding','modes',jsonb_build_array('word-to-definition','definition-to-word'),
        'cardFilter','both','listValue','curated:'||binding.collection_id::text,'sourceValue','all','materialMode','collection',
        'newReviewRatio',2,'dateWindow','all','sessionSize',10));
      IF jsonb_array_length(doc->'trainings')>=100 OR octet_length(doc::text)+octet_length(recipe::text)+48>200000 THEN
        failure := 'training_setups_full';
      ELSE
        doc := jsonb_set(doc,'{trainings}',(doc->'trainings')||jsonb_build_array(recipe));
        IF doc->>'mainTrainingId' IS NULL AND (first_state.status IS DISTINCT FROM 'pending' OR settings.language_code=job.language_code) THEN
          doc := jsonb_set(doc,'{mainTrainingId}',to_jsonb(training_id));
        END IF;
      END IF;
    END IF;
    UPDATE private.starter_training_language_initializations SET status=CASE WHEN failure IS NULL THEN 'complete' ELSE 'pending' END,
      last_failure=failure, training_id=CASE WHEN failure IS NULL THEN recipe->>'id' END
      WHERE user_id=p_user_id AND language_code=job.language_code;
  END LOOP;
  IF first_state.status='pending' THEN
    -- The primary can change to an already completed secondary between retries.
    SELECT * INTO primary_job FROM private.starter_training_language_initializations
      WHERE user_id=p_user_id AND language_code=settings.language_code;
    IF FOUND THEN
      UPDATE private.starter_training_initializations SET status=primary_job.status,
        last_failure=primary_job.last_failure, updated_at=now() WHERE user_id=p_user_id;
      IF primary_job.status='complete' AND doc->>'mainTrainingId' IS NULL
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(doc->'trainings') t WHERE t->>'id'=primary_job.training_id) THEN
        doc := jsonb_set(doc,'{mainTrainingId}',to_jsonb(primary_job.training_id));
      END IF;
    END IF;
  END IF;
  IF doc IS DISTINCT FROM settings.training_setups THEN
    UPDATE public.user_settings SET training_setups=doc,training_setups_revision=training_setups_revision+1,updated_at=now() WHERE user_id=p_user_id;
  END IF;
  SELECT CASE WHEN bool_or(status='pending') THEN 'pending' WHEN bool_or(status='complete') THEN 'complete' END INTO result
    FROM private.starter_training_language_initializations WHERE user_id=p_user_id;
  RETURN coalesce(result,(SELECT status FROM private.starter_training_initializations WHERE user_id=p_user_id),'not_applicable');
END;
$$;

CREATE OR REPLACE FUNCTION public.read_account_starter_snapshot_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE principal uuid := auth.uid();
BEGIN
  IF principal IS NULL OR NOT COALESCE(private.admission_allowed(principal),false) THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501'; END IF;
  RETURN (SELECT jsonb_build_object('revision',coalesce(s.training_setups_revision,0),
    'document',coalesce(s.training_setups,'{"schemaVersion":1,"trainings":[],"mainTrainingId":null}'::jsonb),
    'pendingStarterLanguages', (SELECT CASE WHEN count(*)>0 THEN coalesce(jsonb_agg(j.language_code ORDER BY j.language_code)
        FILTER (WHERE j.last_failure IS DISTINCT FROM 'training_setups_full'),'[]'::jsonb) END
      FROM private.starter_training_language_initializations j WHERE j.user_id=principal AND j.status='pending'),
    'starterStatus',CASE WHEN EXISTS (SELECT 1 FROM private.starter_training_language_initializations j WHERE j.user_id=principal AND j.status='pending')
      THEN 'pending' ELSE coalesce(i.status,(SELECT status FROM private.starter_training_language_initializations j
        WHERE j.user_id=principal AND j.status='complete' LIMIT 1),'not_applicable') END)
    FROM (SELECT principal user_id) owner LEFT JOIN public.user_settings s USING(user_id)
    LEFT JOIN private.starter_training_initializations i USING(user_id));
END;
$$;
REVOKE ALL ON FUNCTION private.starter_training_catalog_v1(uuid),private.starter_language_offer_v1(uuid,jsonb,text),
  private.queue_starter_language_v1(uuid,text),private.on_starter_language_change_v1(),
  public.select_starter_training_language_v1(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.select_starter_training_language_v1(text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
