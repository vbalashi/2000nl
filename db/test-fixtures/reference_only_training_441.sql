-- Disposable database; synthetic source content and learner. Run after DB441.
BEGIN;

DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  dictionary uuid;
  collection uuid;
  reference_collection uuid;
  starter_collection uuid;
  reference_entry uuid := gen_random_uuid();
  trainable_entry uuid := gen_random_uuid();
  personal_entry uuid;
  copied_entry uuid;
  entry uuid;
  idiom_node uuid;
  example_node uuid;
  reference_idiom uuid;
  reference_translation uuid;
  entry_filter jsonb;
  result jsonb;
  state_before jsonb;
  run_id uuid;
  permit_before private.training_current_card_permits;
  marker constant jsonb := '{"reference_only":true}';
  modes constant text[] := ARRAY['word-to-definition','definition-to-word'];
BEGIN
  INSERT INTO auth.users(id, email) VALUES (learner, learner || '@test.invalid');
  PERFORM set_config('request.jwt.claim.sub', learner::text, true);
  INSERT INTO public.dictionaries(language_code, slug, name, publication_state)
    VALUES ('nl', 'eligibility-' || gen_random_uuid(), 'Eligibility fixture', 'general')
    RETURNING id INTO dictionary;
  INSERT INTO public.word_entries(id, dictionary_id, language_code, headword, raw, is_nt2_2000)
    VALUES
      (reference_entry, dictionary, 'nl', 'naslag', '{"meanings":[{"definition":"Referentiewerk","examples":["Dit is een naslag."],"idioms":[{"expression":"bij wijze van naslag","explanation":"om iets op te zoeken"}]}]}', true),
      (trainable_entry, dictionary, 'nl', 'vlieger', '{"meanings":[{"definition":"Speelgoed dat aan een touw vliegt","examples":["Dit is een vlieger."],"idioms":[{"expression":"de vlieger gaat niet op","explanation":"de redenering klopt niet"}]}]}', true);
  personal_entry := public.create_user_dictionary_entry(learner, NULL,
    '{"languageCode":"nl","headword":"zelfgemaakt","definition":"Persoonlijk begrip"}');
  UPDATE public.word_entries SET raw = jsonb_set(raw, '{lexical_v1}', marker) WHERE id = personal_entry;
  INSERT INTO public.user_word_lists(user_id, language_code, name)
    VALUES (learner, 'nl', 'Mixed training fixture') RETURNING id INTO collection;
  PERFORM public.add_entry_to_user_list(learner, collection, reference_entry);
  PERFORM public.add_entry_to_user_list(learner, collection, trainable_entry);
  PERFORM public.add_entry_to_user_list(learner, collection, personal_entry);
  INSERT INTO public.user_word_lists(user_id, language_code, name)
    VALUES (learner, 'nl', 'Reference-only collection fixture') RETURNING id INTO reference_collection;
  PERFORM public.add_entry_to_user_list(learner, reference_collection, reference_entry);
  UPDATE private.starter_training_config SET dictionary_id=NULL, collection_id=NULL WHERE singleton;
  DELETE FROM private.starter_training_languages;
  entry_filter := jsonb_build_object('dictionaryScope', jsonb_build_object('mode','selected','languageCode','nl',
    'dictionaryIds', jsonb_build_array(dictionary)));

  -- Set up both exercise families and extant progress before the editorial
  -- update. Both rows would otherwise be eligible through the same collection.
  FOREACH entry IN ARRAY ARRAY[reference_entry, trainable_entry] LOOP
    idiom_node := gen_random_uuid();
    example_node := gen_random_uuid();
    INSERT INTO private.platform_v2_content_nodes(
      id, entry_id, parent_content_node_id, kind, binding_state, first_source_revision,
      last_source_revision, source_text_fingerprint, diagnostic_locator
    ) VALUES
      (example_node, entry, NULL, 'example', 'active', 'fixture', 'fixture', 'example-' || entry, 'raw.meanings[0].examples[0]'),
      (idiom_node, entry, NULL, 'idiom', 'active', 'fixture', 'fixture', 'idiom-' || entry, 'raw.meanings[0].idioms[0]'),
      (gen_random_uuid(), entry, idiom_node, 'idiom-explanation', 'active', 'fixture', 'fixture',
        'explanation-' || entry, 'raw.meanings[0].idioms[0].explanation');
    IF entry = reference_entry THEN
      reference_idiom := private.ensure_platform_v2_training_exercise_target_v1(
        entry, idiom_node, 'idiom', 'direct', 'fixture', 'idiom-' || entry);
      reference_translation := private.ensure_platform_v2_training_exercise_target_v1(
        entry, example_node, 'translation', 'recall', 'fixture', 'example-' || entry);
    END IF;
    PERFORM public.start_learning_entry_card(learner, entry, 'word-to-definition');
  END LOOP;

  result := public.start_training_session(learner, ARRAY['word-to-definition'], reference_collection,
    'user', 'both', '{}', '5', gen_random_uuid(), 2, public.read_training_start_generation(learner));
  run_id := (result->>'sessionId')::uuid;
  PERFORM public.acknowledge_current_training_card_v1(learner, run_id, reference_entry, 'word-to-definition',
    (SELECT content_version FROM public.word_entries WHERE id = reference_entry),
    (SELECT state_revision::text FROM public.user_card_status
      WHERE user_id = learner AND entry_id = reference_entry AND card_type_id = 'word-to-definition'));
  SELECT * INTO STRICT permit_before FROM private.training_current_card_permits WHERE user_id = learner;
  IF NOT private.current_training_permit_valid_v1(permit_before) THEN
    RAISE EXCEPTION 'fixture reference meaning had no usable permit';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.training_extra_source_entries_v1(learner, collection, 'user', '{}')
    WHERE entry_id = reference_entry) THEN
    RAISE EXCEPTION 'fixture reference meaning was never eligible';
  END IF;
  SELECT jsonb_agg(to_jsonb(s) ORDER BY s.card_type_id) INTO STRICT state_before
  FROM public.user_card_status s WHERE s.user_id = learner AND s.entry_id = reference_entry;
  IF state_before IS NULL THEN RAISE EXCEPTION 'fixture reference meaning has no previous progress'; END IF;
  UPDATE public.word_entries SET raw = jsonb_set(raw, '{lexical_v1}', marker) WHERE id = reference_entry;
  PERFORM public.refresh_dictionary_search_document(reference_entry);
  -- Match the latest content revision so the assertion proves the editorial
  -- guard independently of the pre-existing version check.
  SELECT content_version INTO permit_before.content_version FROM public.word_entries WHERE id = reference_entry;
  IF private.current_training_permit_valid_v1(permit_before) THEN
    RAISE EXCEPTION 'reference meaning still has a usable display permit';
  END IF;

  IF NOT private.entry_access_v1(learner, reference_entry, 'browse')
    OR NOT private.entry_access_v1(learner, reference_entry, 'collection')
    OR NOT private.training_history_entry_access_v1(learner, reference_entry)
    OR private.entry_access_v1(learner, reference_entry, 'train')
    OR NOT private.entry_access_v1(learner, personal_entry, 'train')
    OR strpos(public.lookup_dictionary_entries_v3('naslag','nl',ARRAY[dictionary])::text, reference_entry::text) = 0
    OR strpos(public.get_user_list_memberships_for_entries(learner,ARRAY[reference_entry])::text, collection::text) = 0
    OR (SELECT available_item_count FROM private.training_collection_catalog_cohort_v2(
      learner, '', 'nl', NULL, NULL, 50, ARRAY[collection])) IS DISTINCT FROM 2::bigint
    OR public.training_source_keys_v1('nl') ? ('user:' || reference_collection) THEN
    RAISE EXCEPTION 'reference meaning must remain visible and personal meanings must remain trainable';
  END IF;
  result := public.read_training_recipe_availability_v1(learner, modes, collection, 'user', '{}', 'meaning');
  IF NOT result @> '{"totalMeanings":2,"totalCards":3}' THEN
    RAISE EXCEPTION 'unexpected mixed collection availability: %', result;
  END IF;
  result := public.read_training_recipe_availability_v1(learner, modes, NULL, 'curated', entry_filter, 'meaning');
  IF NOT result @> '{"totalMeanings":1,"totalCards":2}' THEN
    RAISE EXCEPTION 'unexpected dictionary availability: %', result;
  END IF;
  result := public.start_training_session(learner, modes, collection, 'user', 'both', '{}', '5',
    gen_random_uuid(), 2, public.read_training_start_generation(learner));
  run_id := (result->>'sessionId')::uuid;
  IF result->>'plannedTotal' IS DISTINCT FROM '3' OR EXISTS (
    SELECT 1 FROM public.training_session_members m WHERE m.session_id = run_id AND m.entry_id = reference_entry
  ) THEN
    RAISE EXCEPTION 'ordinary planner returned restricted content or lost eligible content: %', result;
  END IF;

  result := public.start_platform_v2_idiom_training_session(learner, 'direct', '5', gen_random_uuid(),
    collection, 'user', 'both', '{"sourceWordStatus":"all"}', 2, public.read_training_start_generation(learner));
  run_id := (result->>'sessionId')::uuid;
  IF result->>'plannedTotal' IS DISTINCT FROM '1' OR NOT EXISTS (
    SELECT 1 FROM public.training_session_exercise_members m
      JOIN private.platform_v2_training_exercise_targets t ON t.id = m.target_id
    WHERE m.session_id = run_id AND t.entry_id = trainable_entry
  ) THEN
    RAISE EXCEPTION 'idiom planner returned restricted content or lost eligible content: %', result;
  END IF;
  result := public.start_platform_v2_translation_training_session_scoped(learner, '5', gen_random_uuid(),
    collection, 'user', 'both', '{}', 2, public.read_training_start_generation(learner));
  run_id := (result->>'sessionId')::uuid;
  IF result->>'plannedTotal' IS DISTINCT FROM '1' OR NOT EXISTS (
    SELECT 1 FROM public.training_session_exercise_members m
      JOIN private.platform_v2_training_exercise_targets t ON t.id = m.target_id
    WHERE m.session_id = run_id AND t.entry_id = trainable_entry
  ) THEN
    RAISE EXCEPTION 'translation planner returned restricted content or lost eligible content: %', result;
  END IF;

  BEGIN
    PERFORM public.start_learning_entry_card(learner, reference_entry, 'definition-to-word');
    RAISE EXCEPTION 'legacy Start action accepted a reference meaning';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'dictionary access denied' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.handle_card_review(learner, reference_entry, 'definition-to-word', 'easy');
    RAISE EXCEPTION 'legacy review accepted a reference meaning';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'dictionary access denied' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_card_view(learner, reference_entry, 'definition-to-word');
    RAISE EXCEPTION 'legacy card view accepted a reference meaning';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'word entry not found' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  BEGIN
    PERFORM public.perform_platform_v2_card_action_as_principal(learner, 'start-learning', reference_entry,
      'definition-to-word', 'untracked', NULL, NULL, NULL, gen_random_uuid(), NULL, 'first_party', NULL, NULL);
    RAISE EXCEPTION 'Platform action accepted a reference meaning';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'entry_not_accessible' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.perform_platform_v2_idiom_exercise_action_as_principal_v1(learner, reference_idiom,
      'untracked', 'easy', gen_random_uuid(), 'direct', NULL, NULL);
    RAISE EXCEPTION 'Platform action accepted an idiom from a reference meaning';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'training_exercise_source_not_eligible' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.perform_platform_v2_translation_exercise_action_as_principal_v1(learner, reference_translation,
      'untracked', 'easy', gen_random_uuid(), 'recall', NULL, NULL);
    RAISE EXCEPTION 'Platform action accepted an example from a reference meaning';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'training_exercise_source_not_eligible' THEN RAISE; END IF;
  END;
  IF (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.card_type_id)
      FROM public.user_card_status s WHERE s.user_id = learner AND s.entry_id = reference_entry)
      IS DISTINCT FROM state_before
    OR EXISTS (SELECT 1 FROM public.user_training_exercise_state s
      WHERE s.user_id = learner AND s.target_id IN (reference_idiom, reference_translation))
    OR NOT EXISTS (SELECT 1 FROM private.platform_v2_training_exercise_targets t WHERE t.id = reference_idiom)
    OR NOT EXISTS (SELECT 1 FROM private.platform_v2_training_exercise_targets t WHERE t.id = reference_translation) THEN
    RAISE EXCEPTION 'reference-only changed existing progress or created new progress';
  END IF;

  INSERT INTO public.word_lists(language_code, slug, name)
    VALUES ('nl', 'eligibility-starter-' || gen_random_uuid(), 'Eligibility starter')
    RETURNING id INTO starter_collection;
  INSERT INTO public.word_list_items(list_id,word_id) VALUES (starter_collection, reference_entry);
  UPDATE private.starter_training_config SET dictionary_id=dictionary, collection_id=starter_collection WHERE singleton;
  IF private.free_training_collections_v2(learner) IS DISTINCT FROM ARRAY[starter_collection]
    OR NOT private.entry_access_v1(learner, reference_entry, 'train-read')
    OR private.entry_access_v1(learner, reference_entry, 'train') THEN
    RAISE EXCEPTION 'Free starter entitlement must not override editorial exclusion';
  END IF;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  copied_entry := public.copy_entry_to_user_dictionary(learner, reference_entry);
  IF NOT private.entry_access_v1(learner, copied_entry, 'train') THEN
    RAISE EXCEPTION 'explicit legacy personal copy should have its own eligibility';
  END IF;
  result := public.preview_independent_entry_copy_v1(reference_entry);
  result := public.copy_independent_entry_v1(gen_random_uuid(), reference_entry, result->>'revision');
  copied_entry := (result->>'entryId')::uuid;
  IF NOT private.entry_access_v1(learner, copied_entry, 'train') THEN
    RAISE EXCEPTION 'explicit independent copy should have its own eligibility';
  END IF;
END
$test$;

ROLLBACK;
