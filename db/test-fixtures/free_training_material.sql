-- Local-only verification for the editorial starter and the Free training boundary.
BEGIN;
DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  starter uuid;
  other_collection uuid;
  mixed uuid;
  dictionary uuid;
  included uuid;
  outside uuid;
  own_entry uuid;
  own_dictionary uuid;
  session_id uuid;
  availability jsonb;
  result jsonb;
  modes constant text[] := ARRAY['word-to-definition'];
BEGIN
  INSERT INTO auth.users(id, email) VALUES (learner, 'free-material-fixture@example.invalid');
  PERFORM set_config('request.jwt.claim.sub', learner::text, true);
  INSERT INTO public.dictionaries(language_code, slug, name, publication_state)
    VALUES ('nl', 'free-training-fixture', 'Editorial fixture', 'general') RETURNING id INTO dictionary;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw,is_nt2_2000)
    VALUES (dictionary,'nl','editorial-included','{"definition":"Included meaning"}',true) RETURNING id INTO included;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw,is_nt2_2000)
    VALUES (dictionary,'nl','editorial-outside','{"definition":"Outside meaning"}',true) RETURNING id INTO outside;
  INSERT INTO public.word_lists(language_code,slug,name) VALUES ('nl','editorial-fixture','Editorial starter') RETURNING id INTO starter;
  INSERT INTO public.word_lists(language_code,slug,name) VALUES ('nl','outside-fixture','Other list') RETURNING id INTO other_collection;
  INSERT INTO public.word_list_items(list_id,word_id) VALUES (starter,included),(other_collection,outside);
  UPDATE private.starter_training_config SET collection_id=starter,dictionary_id=dictionary WHERE singleton;
  own_entry := public.create_user_dictionary_entry(learner,NULL,'{"languageCode":"nl","headword":"own-entry","definition":"Personal meaning"}');
  SELECT dictionary_id INTO own_dictionary FROM public.word_entries WHERE id=own_entry;
  INSERT INTO public.user_word_lists(user_id,language_code,name) VALUES (learner,'nl','Mixed') RETURNING id INTO mixed;
  PERFORM public.add_entry_to_user_list(learner,mixed,included);
  PERFORM public.add_entry_to_user_list(learner,mixed,outside);
  PERFORM public.add_entry_to_user_list(learner,mixed,own_entry);
  IF strpos(public.get_user_list_memberships_for_entries(learner,ARRAY[outside])::text,mixed::text)=0 THEN
    RAISE EXCEPTION 'Membership read omitted a meaning outside Free training';
  END IF;

  IF NOT private.entry_access_v1(learner,outside,'browse') OR private.entry_access_v1(learner,outside,'train') THEN
    RAISE EXCEPTION 'Browse and training access must differ for editorial content outside the starter';
  END IF;
  IF NOT public.is_meaning_outside_free_training_v1(outside)
    OR public.is_meaning_outside_free_training_v1(included)
    OR public.is_meaning_outside_free_training_v1(own_entry)
    OR public.read_training_override_entry_v1(outside) IS NOT NULL
    OR public.read_training_override_entry_v1(included) IS NULL THEN
    RAISE EXCEPTION 'Unexpected availability for direct training intent';
  END IF;
  BEGIN
    PERFORM private.copy_legacy_owned_entry_v1(learner,outside,own_dictionary,'{}');
    RAISE EXCEPTION 'Free copy should reject outside material';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'entry_not_accessible' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.get_enabled_curated_training_list_ids_v1('nl') WHERE id=starter)
    OR EXISTS (SELECT 1 FROM public.get_enabled_curated_training_list_ids_v1('nl') WHERE id<>starter)
    OR (SELECT jsonb_agg(item->>'id') FROM jsonb_array_elements(public.get_training_dictionary_sources_v1(learner,'nl')) item)
       IS DISTINCT FROM jsonb_build_array(own_dictionary::text) THEN
    RAISE EXCEPTION 'Training source catalog has unexpected entries';
  END IF;

  availability := public.read_training_recipe_availability_v1(learner,modes,mixed,'user','{}','meaning');
  IF NOT availability @> '{"totalMeanings":2,"collectionMeaningsOutsideFree":1,"freeMaterialLimited":true}' THEN
    RAISE EXCEPTION 'Unexpected mixed collection availability: %',availability;
  END IF;
  availability := public.read_training_recipe_availability_v1(learner,modes,other_collection,'curated','{}','meaning');
  IF NOT availability @> '{"totalMeanings":0}' THEN
    RAISE EXCEPTION 'Other curated collection was trainable: %',availability;
  END IF;
  availability := public.read_training_recipe_availability_v1(learner,modes,NULL,'curated',
    jsonb_build_object('dictionaryScope',jsonb_build_object('mode','selected','languageCode','nl',
      'dictionaryIds',jsonb_build_array(own_dictionary))),'meaning');
  IF NOT availability @> '{"totalMeanings":1}' THEN
    RAISE EXCEPTION 'Personal dictionary should train without a collection: %',availability;
  END IF;
  IF (SELECT available_item_count FROM private.training_collection_catalog_cohort_v2(learner,'','nl',NULL,NULL,50,ARRAY[mixed])) <> 2 THEN
    RAISE EXCEPTION 'Collection picker counted unavailable material';
  END IF;

  result := public.start_training_session(learner,modes,mixed,'user','both','{}','5');
  session_id := (result->>'sessionId')::uuid;
  IF NOT COALESCE(result @> '{"plannedTotal":2}', false) THEN
    RAISE EXCEPTION 'Unexpected mixed collection session: %',result;
  END IF;
  IF (SELECT count(*) FROM public.training_session_members member
      WHERE member.session_id=(result->>'sessionId')::uuid AND member.entry_id IN (included,own_entry))<>2 THEN
    RAISE EXCEPTION 'Unexpected session members';
  END IF;
  SELECT card INTO result FROM public.get_next_training_session_card(learner,session_id) card LIMIT 1;
  IF result IS NULL OR result @> '{"trainingSessionUnavailable":true}' THEN
    RAISE EXCEPTION 'Expected a permitted first card: %', result;
  END IF;

  UPDATE public.user_settings SET subscription_tier='premium' WHERE user_id=learner;
  availability := public.read_training_recipe_availability_v1(learner,modes,mixed,'user','{}','meaning');
  IF NOT availability @> '{"totalMeanings":3,"collectionMeaningsOutsideFree":0,"freeMaterialLimited":false}' THEN
    RAISE EXCEPTION 'Premium should train all readable values: %',availability;
  END IF;
  result := public.start_training_session(learner,modes,other_collection,'curated','both','{}','5');
  IF NOT result @> '{"plannedTotal":1}' THEN RAISE EXCEPTION 'Premium session: %',result; END IF;
  session_id := (result->>'sessionId')::uuid;
  UPDATE public.user_settings SET subscription_tier='free' WHERE user_id=learner;
  SELECT card INTO result FROM public.get_next_training_session_card(learner,session_id) card LIMIT 1;
  IF result IS NULL OR NOT result @> '{"trainingSessionUnavailable":true,"reason":"dictionary-access-revoked"}' THEN
    RAISE EXCEPTION 'Already planned outside material must not be issued after downgrade: %',result;
  END IF;
END
$test$;
ROLLBACK;
