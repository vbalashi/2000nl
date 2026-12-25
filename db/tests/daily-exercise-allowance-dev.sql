-- Synthetic learner only. Run on a disposable fresh install.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL training.test_reference_now = '2026-03-29 01:59:59+00';
DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  event_id uuid := gen_random_uuid();
  card uuid;
  mode constant text := 'word-to-definition';
  response jsonb;
  snapshot jsonb;
BEGIN
  ASSERT NOT has_function_privilege('anon','public.get_daily_exercise_allowance()','execute');
  ASSERT has_function_privilege('authenticated','public.get_daily_exercise_allowance()','execute');
  ASSERT NOT has_function_privilege('authenticated','private.begin_guest_exercise(uuid,uuid)','execute');
  ASSERT NOT has_function_privilege('authenticated','private.unmetered_start_learning_entry_card(uuid,uuid,text)','execute');
  ASSERT NOT has_table_privilege('authenticated','private.daily_exercise_usage','insert,update,select');
  INSERT INTO auth.users(id,email) VALUES (learner,learner || '@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  INSERT INTO public.user_settings(user_id,training_schedule_timezone)
    VALUES (learner,'Europe/Amsterdam')
    ON CONFLICT(user_id) DO UPDATE SET training_schedule_timezone=excluded.training_schedule_timezone;
  card := public.create_user_dictionary_entry(learner,NULL,
    '{"languageCode":"nl","headword":"zelfgemaakt","definition":"Persoonlijk begrip"}');
  FOR i IN 1..21 LOOP
    PERFORM public.start_learning_entry_card(learner,card,mode);
  END LOOP;
  ASSERT public.get_daily_exercise_allowance() IS NULL;
  ASSERT NOT EXISTS(SELECT FROM private.daily_exercise_usage WHERE user_id=learner);
  PERFORM public.set_access_policy('{"commercialEnabled":true,"dailyLimit":2}','test');
  PERFORM public.perform_platform_card_action(learner,card,mode,'record-view',NULL,NULL,gen_random_uuid()::text,NULL);
  ASSERT public.get_daily_exercise_allowance() @> '{"used":0,"remaining":2}';
  response := public.perform_platform_card_action(learner,card,mode,'start-learning',NULL,NULL,event_id::text,NULL);
  ASSERT response->>'status'='accepted';
  ASSERT public.get_daily_exercise_allowance() @> '{"used":1,"remaining":1}';
  PERFORM public.handle_card_review(learner,card,mode,'success',event_id);
  PERFORM public.handle_card_review(learner,card,mode,'success',event_id);
  PERFORM public.perform_platform_card_action(learner,card,mode,'start-learning',NULL,NULL,event_id::text,NULL);
  snapshot := public.get_daily_exercise_allowance();
  ASSERT snapshot @> '{"limit":2,"used":2,"remaining":0}';
  ASSERT (snapshot->>'resetsAt')::timestamptz = '2026-03-29 02:00+00'::timestamptz;
  BEGIN
    PERFORM public.start_learning_entry_card(learner,card,mode);
    RAISE EXCEPTION 'unexpected acceptance';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'daily_exercise_limit_reached' THEN RAISE; END IF;
  END;
  PERFORM public.perform_platform_card_action(learner,card,mode,'mark-known',NULL,NULL,gen_random_uuid()::text,NULL);
  -- Legacy clients may supply a turn without supplying a receipt ID.
  response := public.perform_platform_card_action(learner,card,mode,'mark-known','easy',
    gen_random_uuid(),NULL,NULL,'first_party',NULL);
  ASSERT response->>'status'='accepted';
  response := public.perform_platform_card_action(learner,card,mode,'mark-unknown','fail',
    NULL,NULL,NULL,'first_party',NULL);
  ASSERT response->>'status'='accepted';
  ASSERT public.get_daily_exercise_allowance() = snapshot;

  event_id := gen_random_uuid();
  PERFORM private.begin_guest_exercise(learner,event_id);
  PERFORM public.perform_platform_card_action(learner,card,mode,'start-learning',NULL,NULL,event_id::text,NULL);
  PERFORM private.end_guest_exercise(learner,event_id);
  ASSERT public.get_daily_exercise_allowance() = snapshot;
  PERFORM public.set_access_policy('{"dailyLimit":1}','lower');
  ASSERT public.get_daily_exercise_allowance() @> '{"remaining":0,"used":2}';
  PERFORM public.set_access_policy('{"dailyLimit":3}','raise');
  ASSERT public.get_daily_exercise_allowance() @> '{"remaining":1,"used":2}';
  PERFORM public.set_access_policy('{"dailyLimit":null}','suspend');
  PERFORM public.start_learning_entry_card(learner,card,mode);
  ASSERT public.get_daily_exercise_allowance() IS NULL;
  PERFORM public.set_access_policy('{"dailyLimit":3}','resume');
  UPDATE public.user_settings SET subscription_tier='premium' WHERE user_id=learner;
  PERFORM public.start_learning_entry_card(learner,card,mode);
  ASSERT public.get_daily_exercise_allowance() IS NULL;
  UPDATE public.user_settings SET subscription_tier='free' WHERE user_id=learner;
  ASSERT public.get_daily_exercise_allowance() @> '{"remaining":1,"used":2}';
  PERFORM set_config('training.test_reference_now','2026-03-29 02:00:00+00',true);
  ASSERT public.get_daily_exercise_allowance() @> '{"remaining":3,"used":0}';
  PERFORM public.set_access_policy('{"dailyLimit":20}','full study day');
  FOR i IN 1..20 LOOP
    PERFORM public.handle_card_review(learner,card,mode,'success',gen_random_uuid());
  END LOOP;
  ASSERT public.get_daily_exercise_allowance() @> '{"limit":20,"used":20,"remaining":0}';
  BEGIN
    PERFORM public.start_learning_entry_card(learner,card,mode);
    RAISE EXCEPTION 'accepted exercise 21';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'daily_exercise_limit_reached' THEN RAISE; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claim.role = 'service_role';
DO $families$
DECLARE
  learner uuid := gen_random_uuid();
  dictionary uuid;
  collection uuid;
  reference_entry uuid := gen_random_uuid();
  trainable_entry uuid := gen_random_uuid();
  entry uuid;
  idiom_node uuid;
  example_node uuid;
  reference_idiom uuid;
  reference_translation uuid;
  event uuid := gen_random_uuid();
  result jsonb;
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
  INSERT INTO public.user_word_lists(user_id, language_code, name)
    VALUES (learner, 'nl', 'Mixed training fixture') RETURNING id INTO collection;
  PERFORM public.add_entry_to_user_list(learner, collection, reference_entry);
  PERFORM public.add_entry_to_user_list(learner, collection, trainable_entry);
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


  PERFORM public.set_access_policy('{"dailyLimit":3}','one remaining');
  ASSERT public.get_daily_exercise_allowance() @> '{"used":2,"remaining":1}';
  result := public.start_training_session(learner, ARRAY['word-to-definition'], collection,
    'user', 'both', '{}', '5', gen_random_uuid(), 2, public.read_training_start_generation(learner));
  ASSERT result->>'plannedTotal'='1', result;
  result := public.start_platform_v2_idiom_training_session(learner, 'direct', '5', gen_random_uuid(),
    collection, 'user', 'both', '{"sourceWordStatus":"all"}', 2, public.read_training_start_generation(learner));
  ASSERT result->>'plannedTotal'='1', result;
  result := public.start_platform_v2_translation_training_session_scoped(learner, '5', gen_random_uuid(),
    collection, 'user', 'both', '{}', 2, public.read_training_start_generation(learner));
  ASSERT result->>'plannedTotal'='1', result;
  FOR i IN 1..2 LOOP
    PERFORM public.perform_platform_v2_idiom_exercise_action_as_principal_v1(learner, reference_idiom,
      'untracked', 'easy', event, 'direct', NULL, NULL);
  END LOOP;
  ASSERT public.get_daily_exercise_allowance() @> '{"used":3,"remaining":0}';
  event := gen_random_uuid();
  BEGIN
    PERFORM public.perform_platform_v2_translation_exercise_action_as_principal_v1(learner, reference_translation,
      'untracked', 'easy', event, 'recall', NULL, NULL);
    RAISE EXCEPTION 'unexpected acceptance';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'daily_exercise_limit_reached' THEN RAISE; END IF;
  END;
  PERFORM public.set_access_policy('{"dailyLimit":4}','raise');
  PERFORM public.perform_platform_v2_translation_exercise_action_as_principal_v1(learner, reference_translation,
    'untracked', 'easy', event, 'recall', NULL, NULL);
  ASSERT public.get_daily_exercise_allowance() @> '{"used":4,"remaining":0}';
END;
$families$;
ROLLBACK;
