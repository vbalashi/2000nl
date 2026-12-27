-- Disposable development database. The test only uses synthetic principals
-- and all their sessions, grants and learning state roll back together.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  client text := 'audiofilms_web';
  proof text := gen_random_uuid()::text;
  mode text := 'word-to-definition';
  actor text := 'connected_client';
  video text := 'nyEcA8XSmag';
  title text := 'Een aflevering';
  author text := 'NOS op 3';
  channel text := 'UCf63l7Wp_wX7T-5ChM_Km9Q';
  origin jsonb := jsonb_build_object('contractVersion','source-context-v2',
    'source',jsonb_build_object('kind','youtube_video','provider','youtube','externalId',video,
      'languageCode','nl','url','https://www.youtube.com/watch?v='||video),
    'location',jsonb_build_object('kind','caption_phrase','startMs',0,'endMs',900),
    'selection',jsonb_build_object('clickedForm','fiets'),
    'context',jsonb_build_object('clickedForm','fiets','text','Een fiets.'));
  another jsonb := jsonb_set(origin,'{source,externalId}','"J44Myjghu5Q"');
  dictionary uuid;
  words uuid[];
  custom_list uuid;
  custom_root uuid := gen_random_uuid();
  acquired uuid;
  root uuid;
  branch uuid;
  leaf uuid;
  answer jsonb;
  initial jsonb;
  action_id text := gen_random_uuid()::text;
  before_state jsonb;
  before_events integer;
  second_language_word uuid;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(learner,learner||'@example.invalid'),(other,other||'@example.invalid');
  INSERT INTO auth.sessions(id,user_id,created_at) VALUES(sid,learner,clock_timestamp());
  INSERT INTO public.connected_clients(client_id,display_name,client_type,allowed_redirect_uris,allowed_scopes,client_secret_hash)
    VALUES(client,'AudioFilms fixture','server_web_app',ARRAY['https://example.invalid'],
      ARRAY['platform:read','platform:write'],gen_random_uuid()::text) ON CONFLICT(client_id) DO NOTHING;
  INSERT INTO public.connected_client_grants(client_id,user_id,scopes)
    VALUES(client,learner,ARRAY['platform:read','platform:write']);
  INSERT INTO public.connected_client_sessions(client_id,user_id,scopes,access_token_hash,access_token_expires_at,
    refresh_token_hash,credential_version,auth_session_id,provider_session_ciphertext,backend_proof_hash,
    refresh_token_expires_at,refresh_token_family_hashes,grant_revision)
    SELECT client,learner,g.scopes,gen_random_uuid()::text,now()+interval '1 hour',gen_random_uuid()::text,2,sid,
      'fixture',encode(sha256(convert_to(proof,'UTF8')),'hex'),now()+interval '1 day',
      ARRAY[gen_random_uuid()::text],g.authority_revision
    FROM public.connected_client_grants g WHERE g.user_id=learner AND g.client_id=client;
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  PERFORM set_config('request.jwt.claim.session_id',sid::text,true);
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,owner_user_id,schema_key,schema_version)
    VALUES('nl',gen_random_uuid()::text,'Fixture','user','private',learner,'user-entry-v1',1)
    RETURNING id INTO dictionary;
  WITH entries AS (
    INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,management_kind,raw)
      SELECT dictionary,'nl','woord-'||n,'noun','user','{}' FROM generate_series(1,8) n RETURNING id
  ) SELECT array_agg(id) INTO words FROM entries;

  -- Never adopt an unrelated same-name collection or label (including a
  -- group with an open invitation but no accepted subscriptions).
  custom_list := (public.create_user_word_list(learner,title)->>'id')::uuid;
  PERFORM public.mutate_collection_labels_v1(learner,0,jsonb_build_object(
    'type','create','id',custom_root,'name','YouTube'));
  INSERT INTO private.label_sharing_roots(owner_user_id,label_id,is_open,invitation_code)
    VALUES(learner,custom_root,true,gen_random_uuid()::text);

  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,origin,actor,client,title,author,channel);
    RAISE EXCEPTION 'Missing proof accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.get_audiofilms_video_collections_v1(learner,client,video);
    RAISE EXCEPTION 'Missing proof accepted for history';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.headers',jsonb_build_object('x-connect-backend-proof',proof)::text,true);
  ASSERT public.get_audiofilms_video_collections_v1(learner,client,video)='[]'::jsonb;
  BEGIN
    PERFORM public.get_audiofilms_video_collections_v1(other,client,video);
    RAISE EXCEPTION 'Cross-account read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.get_audiofilms_video_collections_v1(learner,'audiofilms_server',video);
    RAISE EXCEPTION 'Unbound reader';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.get_audiofilms_video_collections_v1(learner,client,'bad');
    RAISE EXCEPTION 'Malformed read';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(other,words[1],mode,action_id,origin,actor,client,title,author,channel);
    RAISE EXCEPTION 'Cross-account creation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,origin,actor,'audiofilms_server',title,author);
    RAISE EXCEPTION 'Unbound client';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,
      jsonb_set(origin,'{source,externalId}','"bad"'),actor,client,title,author);
    RAISE EXCEPTION 'Malformed source';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  initial := public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,origin,actor,client,title,author,channel);
  EXECUTE 'RESET ROLE';
  acquired := (initial#>>'{collection,id}')::uuid;
  ASSERT acquired IS NOT NULL AND acquired<>custom_list;
  ASSERT initial#>>'{collection,name}'=title||' (2)',initial;
  ASSERT initial#>'{collection,labelNames}'=jsonb_build_array('YouTube',author,title),initial;
  ASSERT initial#>>'{provenance,status}'='accepted';
  ASSERT (SELECT source_details FROM public.user_word_lists WHERE id=acquired)=jsonb_build_object(
    'materialKind','video','originKind','youtube','materialTitle',title,'creatorName',author,
    'url','https://www.youtube.com/watch?v='||video);
  ASSERT EXISTS(SELECT FROM public.user_card_action_events e JOIN public.learning_sources s ON s.id=e.source_id
    JOIN public.learning_source_locations l ON l.id=e.location_id WHERE e.user_id=learner AND e.entry_id=words[1]
      AND e.action='start-learning' AND e.connected_client_id=client AND s.external_id=video
      AND l.start_ms=0 AND l.end_ms=900 AND e.clicked_form='fiets' AND NOT (e.source_context->'source' ? 'title'));
  ASSERT EXISTS(SELECT FROM public.user_word_list_items WHERE list_id=acquired AND word_id=words[1]);
  ASSERT NOT EXISTS(SELECT FROM public.user_word_list_items WHERE list_id=custom_list);
  SELECT initial_labels[1],initial_labels[2],initial_labels[3] INTO root,branch,leaf
    FROM private.audiofilms_video_collections WHERE collection_id=acquired;
  ASSERT root<>custom_root;
  ASSERT EXISTS(SELECT FROM private.collection_labels WHERE id=root AND parent_id IS NULL);
  ASSERT EXISTS(SELECT FROM private.collection_labels WHERE id=branch AND parent_id=root);
  ASSERT EXISTS(SELECT FROM private.collection_labels WHERE id=leaf AND parent_id=branch);

  SELECT to_jsonb(s) INTO STRICT before_state FROM public.user_card_status s
    WHERE user_id=learner AND entry_id=words[1] AND card_type_id=mode;
  answer := public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,origin,actor,client,'Changed','Changed');
  ASSERT answer->'collection'=initial->'collection' AND answer#>>'{provenance,status}'='duplicate';
  ASSERT before_state=(SELECT to_jsonb(s) FROM public.user_card_status s
    WHERE user_id=learner AND entry_id=words[1] AND card_type_id=mode);
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[2],mode,action_id,origin,actor,client,title,author);
    RAISE EXCEPTION 'Different meaning accepted with same event id';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='platform_action_idempotency_conflict'; END;
  UPDATE public.user_word_lists SET name='My title' WHERE id=acquired;
  answer := public.start_audiofilms_video_learning_v1(learner,words[2],mode,'second',origin,actor,client,'Updated',author);
  ASSERT answer#>>'{collection,id}'=acquired::text AND answer#>>'{collection,name}'='My title';
  ASSERT (SELECT count(*) FROM public.user_word_list_items WHERE list_id=acquired)=2;

  -- Same author and same title are not a destination key. Reuse just the
  -- safe channel path and give another video its own list and leaf label.
  answer := public.start_audiofilms_video_learning_v1(learner,words[8],mode,'same-title',
    jsonb_set(origin,'{source,externalId}','"ZA0BCdEf2HI"'),actor,client,title,author,channel);
  ASSERT (answer#>>'{collection,id}')::uuid NOT IN (acquired,custom_list);
  ASSERT EXISTS (SELECT FROM private.audiofilms_video_collections m
    WHERE m.collection_id=(answer#>>'{collection,id}')::uuid AND m.initial_labels[1]=root
      AND m.initial_labels[2]=branch AND m.initial_labels[3]<>leaf);

  INSERT INTO public.languages(code,name) VALUES('en','English') ON CONFLICT(code) DO NOTHING;
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,owner_user_id,schema_key,schema_version)
    VALUES('en',gen_random_uuid()::text,'Fixture','user','private',learner,'user-entry-v1',1)
    RETURNING id INTO dictionary;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,management_kind,raw)
    VALUES(dictionary,'en','word','noun','user','{}') RETURNING id INTO second_language_word;
  answer := public.start_audiofilms_video_learning_v1(learner,second_language_word,mode,'other-language',
    jsonb_set(origin,'{source,languageCode}','"en"'),actor,client,title,author,channel);
  ASSERT (answer#>>'{collection,id}')::uuid NOT IN (acquired,custom_list);
  ASSERT EXISTS (SELECT FROM private.audiofilms_video_collections m
    WHERE m.collection_id=(answer#>>'{collection,id}')::uuid AND m.language_code='en' AND m.video_id=video);

  EXECUTE 'SET LOCAL ROLE authenticated';
  ASSERT public.get_audiofilms_video_collections_v1(learner,client,video)=jsonb_build_array(
    jsonb_build_object('id',answer#>>'{collection,id}','title',answer#>>'{collection,name}',
      'videoId',video,'languageCode','en'),
    jsonb_build_object('id',acquired,'title','My title','videoId',video,'languageCode','nl'));
  EXECUTE 'RESET ROLE';

  INSERT INTO private.label_sharing_roots(owner_user_id,label_id,is_open,invitation_code)
    VALUES(learner,root,true,gen_random_uuid()::text);
  SELECT count(*) INTO before_events FROM public.user_card_action_events WHERE user_id=learner;
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[3],mode,'shared',origin,actor,client,title,author);
    RAISE EXCEPTION 'Open group modified';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN ASSERT SQLERRM='collection_audience_confirmation_required'; END;
  ASSERT (SELECT count(*) FROM public.user_card_action_events WHERE user_id=learner)=before_events;
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner AND entry_id=words[3]);
  ASSERT NOT EXISTS(SELECT FROM public.user_word_list_items WHERE list_id=acquired AND word_id=words[3]);

  -- A different video should start in a new private branch.
  answer := public.start_audiofilms_video_learning_v1(learner,words[3],mode,'other',another,actor,client,repeat('é',210),author,channel);
  ASSERT length(answer#>>'{collection,name}')=100 AND length(answer#>>'{collection,labelNames,2}')=100;
  ASSERT (SELECT initial_labels[1] FROM private.audiofilms_video_collections
    WHERE collection_id=(answer#>>'{collection,id}')::uuid) NOT IN (root,custom_root);
  ASSERT NOT EXISTS (SELECT FROM private.label_subtree_owned_collections_v1(learner,root)
    WHERE collection_id=(answer#>>'{collection,id}')::uuid);
  answer := public.start_audiofilms_video_learning_v1(learner,words[4],mode,'no-metadata',
    jsonb_set(origin,'{source,externalId}','"q0dHFtqZAGo"'),actor,client,NULL,NULL);
  ASSERT answer#>>'{collection,name}'='q0dHFtqZAGo' AND answer#>'{collection,labelNames}'='["YouTube","q0dHFtqZAGo"]'::jsonb;

  -- A direct share is protected before its first subscription as well.
  UPDATE private.label_sharing_roots SET is_open=false,invitation_code=NULL WHERE label_id=root;
  INSERT INTO private.collection_sharing_roots(owner_user_id,collection_id,is_open) VALUES(learner,acquired,true);
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[5],mode,'direct',origin,actor,client,title,author);
    RAISE EXCEPTION 'Open collection modified';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN ASSERT SQLERRM='collection_audience_confirmation_required'; END;
  DELETE FROM private.collection_sharing_roots WHERE collection_id=acquired;
  DELETE FROM public.user_word_list_items WHERE list_id=acquired AND word_id=words[1];
  PERFORM public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,origin,actor,client,title,author);
  ASSERT NOT EXISTS(SELECT FROM public.user_word_list_items WHERE list_id=acquired AND word_id=words[1]);

  -- Opt-in is explicit. Never convert an old event to a collection write.
  PERFORM public.perform_platform_card_action(learner,words[6],mode,'start-learning',NULL,NULL,'ordinary',origin,actor,client);
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[6],mode,'ordinary',origin,actor,client,title,author);
    RAISE EXCEPTION 'Old event became an import';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN ASSERT SQLERRM='platform_action_idempotency_conflict'; END;
  ASSERT NOT EXISTS(SELECT FROM public.user_word_list_items WHERE list_id=acquired AND word_id=words[6]);

  DELETE FROM public.user_word_lists WHERE id=acquired;
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[1],mode,action_id,origin,actor,client,title,author);
    RAISE EXCEPTION 'Deleted collection resurrected';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN ASSERT SQLERRM='platform_action_idempotency_conflict'; END;
  ASSERT NOT EXISTS (SELECT FROM private.audiofilms_video_collections WHERE owner_id=learner AND video_id=video AND language_code='nl');
  UPDATE public.connected_client_sessions SET scopes=ARRAY['platform:write'] WHERE auth_session_id=sid;
  BEGIN
    PERFORM public.get_audiofilms_video_collections_v1(learner,client,video);
    RAISE EXCEPTION 'Write-only session read history';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.connected_client_sessions SET scopes=ARRAY['platform:read'] WHERE auth_session_id=sid;
  answer := public.get_audiofilms_video_collections_v1(learner,client,video);
  ASSERT jsonb_array_length(answer)=1 AND answer#>>'{0,languageCode}'='en';
  BEGIN
    PERFORM public.start_audiofilms_video_learning_v1(learner,words[7],mode,'read',origin,actor,client,title,author);
    RAISE EXCEPTION 'Read-only session wrote state';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$test$;
ROLLBACK;
