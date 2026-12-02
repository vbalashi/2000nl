-- Transactional fixture for assistant previews. A Free account can browse these meanings.
\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE
  learner uuid := gen_random_uuid(); other_learner uuid := gen_random_uuid();
  dictionary uuid; first_id uuid; second_id uuid; personal uuid; foreign_id uuid;
  target uuid; saved jsonb; shared_list uuid; root_id uuid; lifetime uuid;
  actual jsonb; prior jsonb; expected_ids jsonb; actual_ids jsonb;
  term text := 'collectionparity'; missing text := 'unmatchedbatchtoken';
BEGIN
  INSERT INTO auth.users(id,email) VALUES (learner,learner::text||'@example.invalid'),(other_learner,other_learner::text||'@example.invalid');
  INSERT INTO public.dictionaries(language_code,slug,name,publication_state,minimum_subscription_tier)
    VALUES ('nl','batch-'||learner,'Fixture','general','free') RETURNING id INTO dictionary;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,meaning_id,raw) VALUES
    (dictionary,'nl',term,1,'{"meanings":[{"definition":"Meaning one"}]}') RETURNING id INTO first_id;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,meaning_id,raw) VALUES
    (dictionary,'nl',term,2,'{"meanings":[{"definition":"Meaning two"}]}') RETURNING id INTO second_id;
  PERFORM set_config('request.jwt.claim.sub',other_learner::text,true);
  foreign_id:=public.create_user_dictionary_entry(other_learner,NULL,jsonb_build_object('headword',term,'definition','Private','languageCode','nl'));
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  personal:=public.create_user_dictionary_entry(learner,NULL,jsonb_build_object('headword',term,'definition','Mine','languageCode','nl'));
  UPDATE public.user_settings SET material_preferences=jsonb_set(material_preferences,'{learningLanguages}','[]') WHERE user_id=learner;
  PERFORM public.refresh_dictionary_search_document(entry,2) FROM unnest(ARRAY[first_id,second_id,personal,foreign_id]) entry;
  actual:=public.assistant_collection_terms_v1(learner,'nl',ARRAY[term,missing]);
  prior:=public.search_library_category_v1(learner,term,'nl',NULL,'{}',NULL,'headwords',30,NULL);
  SELECT jsonb_agg(hit#>'{entry,id}' ORDER BY ord) INTO expected_ids FROM jsonb_array_elements(prior#>'{groups,0,items}') WITH ORDINALITY t(hit,ord) WHERE hit#>>'{entry,headword}'=term;
  SELECT jsonb_agg(hit->'entryId' ORDER BY ord) INTO actual_ids FROM jsonb_array_elements(actual#>'{0,candidates}') WITH ORDINALITY t(hit,ord);
  IF actual_ids IS DISTINCT FROM expected_ids OR jsonb_array_length(actual_ids) IS DISTINCT FROM 3
    OR NOT actual_ids ?& ARRAY[first_id::text,second_id::text,personal::text] OR actual_ids ? foreign_id::text
    OR actual->1 IS DISTINCT FROM jsonb_build_object('term',missing,'candidates','[]'::jsonb) THEN
    RAISE EXCEPTION 'Batch meanings or ownership differ from exact Library results';
  END IF;
  target := (public.create_user_word_list(learner,'Preview result',NULL,'nl','nl')->>'id')::uuid;
  saved := public.add_assistant_collection_meanings_v1(gen_random_uuid(),target,'nl',ARRAY[first_id,second_id,personal]);
  IF (saved->>'addedCount')::int IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'Free confirmed meanings did not save'; END IF;

  PERFORM set_config('request.jwt.claim.sub',other_learner::text,true);
  shared_list := (public.create_user_word_list(other_learner,'Shared fixture',NULL,'nl','nl')->>'id')::uuid;
  PERFORM public.add_entry_to_user_list(other_learner,shared_list,foreign_id);
  INSERT INTO private.collection_sharing_roots(owner_user_id,collection_id,is_open)
    VALUES(other_learner,shared_list,true) RETURNING id,access_lifetime INTO root_id,lifetime;
  INSERT INTO private.collection_sharing_subscriptions(user_id,root_id,access_lifetime) VALUES(learner,root_id,lifetime);
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  actual:=public.assistant_collection_terms_v1(learner,'nl',ARRAY[term]);
  IF NOT (actual#>'{0,candidates}') @> jsonb_build_array(jsonb_build_object('entryId',foreign_id)) THEN
    RAISE EXCEPTION 'Readable shared meaning missing from preview';
  END IF;
  UPDATE private.collection_sharing_roots SET is_open=false WHERE id=root_id;
  UPDATE public.user_settings SET material_preferences=jsonb_set(material_preferences,'{disabledDictionaryIds}',jsonb_build_array(dictionary)) WHERE user_id=learner;
  actual:=public.assistant_collection_terms_v1(learner,'nl',ARRAY[term]);
  IF jsonb_array_length(actual#>'{0,candidates}') IS DISTINCT FROM 1 OR (actual#>>'{0,candidates,0,entryId}') IS DISTINCT FROM personal::text THEN
    RAISE EXCEPTION 'Disabled dictionary changed collection preview scope';
  END IF;
  UPDATE public.user_settings SET material_preferences=jsonb_set(material_preferences,'{learningLanguages}','[{"code":"en","paused":false},{"code":"nl","paused":true}]') WHERE user_id=learner;
  IF (public.assistant_collection_terms_v1(learner,'nl',ARRAY[term])#>'{0,candidates}') IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Paused learning language returned candidates';
  END IF;
END
$test$;
ROLLBACK;
