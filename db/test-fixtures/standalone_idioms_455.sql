-- Disposable DB only. Synthetic learner and independently bound definitions.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  slug text := 'test-'||gen_random_uuid();
  dictionary uuid;
  run uuid;
  entry uuid;
  first_entry uuid;
  node uuid;
  nested uuid;
  manifest text := repeat('a',64);
  edition text := repeat('b',64);
  key text;
  fp text;
  definition text;
  direction text;
  filters jsonb;
  result jsonb;
  target uuid;
  sid uuid;
  item jsonb;
  material jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES (learner,learner||'@test.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  INSERT INTO public.dictionaries(language_code,slug,name,publication_state)
    VALUES('nl',slug,'Synthetic expressions','general') RETURNING id INTO dictionary;
  INSERT INTO private.dictionary_import_runs(dictionary_id,identity_scheme_version,artifact_format_version,
    manifest_checksum,input_checksum,source_record_count,artifact_count,status)
    VALUES (dictionary,'stable-v1','v1',manifest,manifest,2,2,'completed') RETURNING id INTO run;
  FOR i IN 1..2 LOOP
    key := 'example-'||i;
    definition := 'Betekenis '||i;
    fp := encode(sha256(convert_to(definition,'UTF8')),'hex');
    -- Load the classification before the corresponding source entry exists.
    INSERT INTO private.standalone_idiom_registry VALUES
      (slug,'nl','stable-v1',key,manifest,repeat('c',64),fp,edition);
    INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw)
      VALUES (dictionary,'nl','Uitdrukking '||i,jsonb_build_object(
        '_source',jsonb_build_object('source_entry_key',key,'identity_scheme_version','stable-v1'),
        'meanings',jsonb_build_array(jsonb_build_object('definition',definition,'examples',jsonb_build_array('Test.')))))
      RETURNING id INTO entry;
    IF i=1 THEN first_entry:=entry; END IF;
    INSERT INTO private.source_entry_bindings(dictionary_id,identity_scheme_version,source_entry_key,source_group_key,
      sense_ordinal,word_entry_id,binding_state,first_seen_run_id,last_seen_run_id,manifest_checksum,
      content_fingerprint_version,content_fingerprint,identity_evidence,reconciliation_decision)
    VALUES (dictionary,'stable-v1',key,key,1,entry,'active',run,run,manifest,'v1',repeat('c',64),'{}','{}');
    INSERT INTO private.platform_v2_content_nodes(entry_id,kind,binding_state,first_source_revision,last_source_revision,
      source_text_fingerprint,diagnostic_locator,canonical_source_text)
    VALUES (entry,'definition','active','1','1',fp,'raw.meanings[0].definition',definition)
    RETURNING id INTO node;
    INSERT INTO private.platform_v2_content_nodes(entry_id,kind,binding_state,first_source_revision,last_source_revision,
      source_text_fingerprint,diagnostic_locator,canonical_source_text)
    VALUES (entry,'example','active','1','1','example','raw.meanings[0].examples[0]','Test.');
  END LOOP;
  ASSERT (SELECT count(*)=2 FROM private.active_standalone_idioms_v1 WHERE classification_revision=edition);
  filters:=jsonb_build_object('dictionaryScope',jsonb_build_object('mode','selected','languageCode','nl',
    'dictionaryIds',jsonb_build_array(dictionary)),'sourceWordStatus','all');
  UPDATE private.source_entry_bindings SET manifest_checksum=repeat('d',64) WHERE dictionary_id=dictionary;
  ASSERT NOT EXISTS (SELECT FROM private.active_standalone_idioms_v1 WHERE classification_revision=edition);
  UPDATE private.source_entry_bindings SET manifest_checksum=manifest WHERE dictionary_id=dictionary;
  UPDATE public.word_entries SET raw=raw||'{"lexical_v1":{"reference_only":true}}'::jsonb WHERE id=first_entry;
  ASSERT (SELECT count(*)=1 FROM private.active_standalone_idioms_v1 WHERE classification_revision=edition);
  UPDATE public.word_entries SET raw=raw-'lexical_v1' WHERE id=first_entry;
  ASSERT NOT EXISTS (SELECT FROM private.training_idiom_source_nodes_v1(learner,'direct',NULL,'curated',
    filters||'{"sourceWordStatus":"learning"}'));
  FOREACH direction IN ARRAY ARRAY['direct','reverse'] LOOP
    result:=public.read_training_recipe_availability_v1(learner,ARRAY['idiom:'||direction],NULL,'curated',filters,'idiom');
    ASSERT (result->>'totalCards')::int=2, result;
    result:=public.start_platform_v2_idiom_training_session(learner,direction,'2',gen_random_uuid(),NULL,'curated',
      'both',filters,2,public.read_training_start_generation(learner));
    ASSERT jsonb_array_length(result->'members')=2, result;
    sid:=(result->>'sessionId')::uuid;
    item:=public.read_platform_v2_idiom_training_session_next(learner,sid);
    ASSERT item->>'status'='ready' AND item->>'expressionSourcePath'='headword'
      AND item->>'explanationSourcePath'='raw.meanings[0].definition'
      AND item->'exampleSourcePaths'='["raw.meanings[0].examples[0]"]'::jsonb,item;
    target:=(item->>'targetId')::uuid;
    ASSERT NOT private.standalone_idiom_member_v1(learner,target,gen_random_uuid());
    ASSERT NOT private.standalone_idiom_member_v1(gen_random_uuid(),target,sid);
    ASSERT private.standalone_idiom_member_v1(learner,target,sid);
    PERFORM set_config('request.jwt.claim.role','service_role',true);
    result:=public.read_platform_v2_training_exercise_target_v1(learner,item->>'targetKey');
    ASSERT result->>'entryId'=item->>'entryId',result;
    result:=public.read_platform_v2_training_exercise_target_v1(gen_random_uuid(),item->>'targetKey');
    ASSERT result->>'error'='training_exercise_target_not_found',result;
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    BEGIN
      PERFORM private.perform_platform_v2_idiom_exercise_action_v1(learner,target,'untracked','success',gen_random_uuid(),NULL);
      RAISE EXCEPTION 'out-of-session action succeeded';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'training_exercise_source_not_eligible' THEN RAISE; END IF;
    END;
    PERFORM public.acknowledge_current_training_card_v1(learner,sid,(item->>'entryId')::uuid,'idiom:'||direction,
      (SELECT content_version FROM public.word_entries WHERE id=(item->>'entryId')::uuid),'untracked',target,direction);
    result:=private.reserve_next_exercise_training_card_v1(learner,sid,target,'idiom');
    ASSERT result#>>'{candidate,expressionSourcePath}'='headword',result;
    result:=private.perform_platform_v2_idiom_exercise_action_v1(learner,target,'untracked','success',gen_random_uuid(),sid);
    ASSERT result->>'status'='accepted',result;
  END LOOP;

  -- A source revision drops the eligibility of the queued second target too.
  item:=public.read_platform_v2_idiom_training_session_next(learner,sid);
  ASSERT item->>'status'='ready',item;
  target:=(item->>'targetId')::uuid;
  -- Classification is revoked on content drift and cannot be transferred.
  UPDATE private.source_entry_bindings SET content_fingerprint=repeat('e',64) WHERE dictionary_id=dictionary;
  ASSERT NOT EXISTS (SELECT FROM private.active_standalone_idioms_v1 WHERE classification_revision=edition);
  ASSERT private.project_idiom_training_candidate_v1(learner,target) IS NULL;
  ASSERT (public.read_platform_v2_idiom_training_session_next(learner,sid)->>'status')='unavailable';
  BEGIN
    PERFORM private.perform_platform_v2_idiom_exercise_action_v1(learner,target,'untracked','success',gen_random_uuid(),sid);
    RAISE EXCEPTION 'stale classification accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'training_exercise_target_unavailable' THEN RAISE; END IF;
  END;
  UPDATE private.source_entry_bindings SET content_fingerprint=repeat('c',64) WHERE dictionary_id=dictionary;
  UPDATE private.standalone_idiom_registry SET definition_fingerprint=repeat('d',64) WHERE dictionary_slug=slug;
  ASSERT NOT EXISTS (SELECT FROM private.active_standalone_idioms_v1 WHERE classification_revision=edition);
  BEGIN
    PERFORM private.ensure_platform_v2_training_exercise_target_v1(entry,node,'idiom','direct','2',fp);
    RAISE EXCEPTION 'unregistered definition accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'training_exercise_idiom_node_required' THEN RAISE; END IF;
  END;

  -- Embedded idioms still use their own explanation and examples.
  INSERT INTO private.platform_v2_content_nodes(entry_id,kind,binding_state,first_source_revision,
    last_source_revision,source_text_fingerprint,diagnostic_locator)
  VALUES (first_entry,'idiom','active','1','1','nested','raw.meanings[0].idioms[0]') RETURNING id INTO nested;
  INSERT INTO private.platform_v2_content_nodes(entry_id,kind,binding_state,first_source_revision,
    last_source_revision,source_text_fingerprint,diagnostic_locator,parent_content_node_id)
  VALUES (first_entry,'idiom-explanation','active','1','1','explanation','raw.meanings[0].idioms[0].explanation',nested),
         (first_entry,'example','active','1','1','inside','raw.meanings[0].idioms[0].examples[0]',nested);
  target:=private.ensure_platform_v2_training_exercise_target_v1(first_entry,nested,'idiom','direct','1','nested');
  material:=private.project_idiom_training_candidate_v1(learner,target);
  ASSERT material->>'expressionSourcePath'='raw.meanings[0].idioms[0]'
     AND material->>'explanationSourcePath'='raw.meanings[0].idioms[0].explanation'
     AND material->'exampleSourcePaths'='["raw.meanings[0].idioms[0].examples[0]"]'::jsonb,material;
  ASSERT (SELECT count(*)=1 FROM private.training_idiom_source_nodes_v1(learner,'direct',NULL,'curated',filters));
END
$test$;
ROLLBACK;
