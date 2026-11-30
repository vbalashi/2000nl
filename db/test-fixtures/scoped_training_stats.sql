-- Functional compatibility of the public stats RPC across its material scopes.
BEGIN;
DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  author uuid := gen_random_uuid();
  readable uuid;
  restricted uuid;
  active_entry uuid;
  archived_entry uuid;
  restricted_entry uuid;
  owned uuid;
  curated uuid;
  received uuid;
  invite text;
  modes text[] := ARRAY['word-to-definition','definition-to-word'];
  expected jsonb := '{"dailyNewLimit":13,"newWordsToday":1,"newCardsToday":1,
    "learningStartedToday":1,"graduatedNewWordsToday":1,"reviewWordsDone":1,"reviewCardsDone":1,
    "reviewWordsDue":1,"reviewCardsDue":1,"totalWordsLearned":2,"totalWordsInList":1}';
  empty_stats jsonb := '{"dailyNewLimit":13,"newWordsToday":0,"newCardsToday":0,
    "learningStartedToday":0,"graduatedNewWordsToday":0,"reviewWordsDone":0,"reviewCardsDone":0,
    "reviewWordsDue":0,"reviewCardsDue":0,"totalWordsLearned":0,"totalWordsInList":0}';
  default_count integer;
  scope record;
  four_args jsonb;
  five_args jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES (learner,learner::text || '@stats.invalid'),(author,author::text || '@stats.invalid');
  UPDATE public.user_settings SET daily_new_limit=13, training_schedule_timezone='Pacific/Kiritimati' WHERE user_id=learner;
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  default_count := (public.get_detailed_training_stats(learner,modes,NULL,'curated')->>'totalWordsInList')::integer;

  INSERT INTO public.dictionaries(language_code,slug,name,publication_state) VALUES
    ('nl',learner::text,'Readable','general') RETURNING id INTO readable;
  INSERT INTO public.dictionaries(language_code,slug,name,publication_state) VALUES
    ('nl',author::text,'Unpublished','unpublished') RETURNING id INTO restricted;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw,is_nt2_2000) VALUES
    (readable,'nl','active', '{"definition":"Active"}',true) RETURNING id INTO active_entry;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw,is_nt2_2000) VALUES
    (restricted,'nl','restricted','{"definition":"Restricted"}',true) RETURNING id INTO restricted_entry;
  archived_entry := public.create_user_dictionary_entry(learner,NULL,'{"languageCode":"nl","headword":"archived","definition":"Archived"}');
  UPDATE public.word_entries SET is_nt2_2000=true WHERE id=archived_entry;

  INSERT INTO public.word_lists(language_code,slug,name) VALUES('nl',learner::text,'Curated') RETURNING id INTO curated;
  INSERT INTO public.user_word_lists(user_id,language_code,name) VALUES(learner,'nl','Owned') RETURNING id INTO owned;
  INSERT INTO public.user_word_lists(user_id,language_code,name) VALUES(author,'nl','Received') RETURNING id INTO received;
  INSERT INTO public.word_list_items(list_id,word_id) SELECT curated, unnest(ARRAY[active_entry,archived_entry,restricted_entry]);
  INSERT INTO public.user_word_list_items(list_id,word_id) SELECT owned, unnest(ARRAY[active_entry,archived_entry,restricted_entry]);
  INSERT INTO public.user_word_list_items(list_id,word_id) VALUES (received,active_entry);

  UPDATE private.collection_sharing_rollout SET new_writes_enabled=true WHERE singleton AND NOT new_writes_enabled;
  PERFORM set_config('request.jwt.claim.sub',author::text,true);
  invite := public.command_collection_share_v1(gen_random_uuid(),'open',received,0)->>'invitationCode';
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  PERFORM public.command_collection_share_v1(gen_random_uuid(),'accept',NULL,NULL,invite);

  INSERT INTO public.user_card_status(user_id,entry_id,card_type_id,fsrs_enabled,hidden,next_review_at)
    VALUES (learner,active_entry,modes[1],true,false,now()-interval '2 days'),
           (learner,active_entry,modes[2],true,true,now()-interval '2 days'),
           (learner,archived_entry,modes[1],true,false,now()-interval '2 days'),
           (learner,restricted_entry,modes[1],true,false,now()-interval '2 days');
  INSERT INTO public.user_review_log(user_id,word_id,mode,grade,review_type,interval_after) VALUES
    (learner,archived_entry,modes[1],3,'new',2), (learner,archived_entry,modes[1],3,'review',0.25),
    (learner,restricted_entry,modes[1],3,'review',2);
  INSERT INTO public.user_card_action_events(user_id,entry_id,card_type_id,action,action_payload_hash)
    VALUES (learner,archived_entry,modes[1],'start-learning','fixture');
  PERFORM public.delete_user_dictionary_entry(learner,archived_entry);

  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.get_detailed_training_stats(author,modes,received,'user');
    RAISE EXCEPTION 'Missing authenticated principal check';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'unauthorized: user_id does not match authenticated user' THEN RAISE; END IF;
  END;
  FOR scope IN SELECT * FROM (VALUES
      (owned,'user',expected), (curated,'curated',expected), (curated,NULL,expected),
      (NULL,'curated',expected || jsonb_build_object('totalWordsInList',default_count+1)),
      (received,'user',empty_stats), (owned,'curated',empty_stats), (gen_random_uuid(),'user',empty_stats)
  ) inputs(id,kind,stats) LOOP
    four_args := public.get_detailed_training_stats(learner,modes,scope.id,scope.kind);
    five_args := public.get_detailed_training_stats(learner,modes,scope.id,scope.kind,'America/New_York');
    IF four_args IS DISTINCT FROM scope.stats OR five_args IS DISTINCT FROM scope.stats THEN
      RAISE EXCEPTION 'Stats mismatch for % %: expected %, received % / %',scope.kind,scope.id,scope.stats,four_args,five_args;
    END IF;
  END LOOP;
  IF public.get_detailed_training_stats(learner,ARRAY[]::text[],owned,'user') IS DISTINCT FROM
     public.get_detailed_training_stats(learner,ARRAY[modes[1]],owned,'user') THEN
    RAISE EXCEPTION 'Empty modes must select the default direction';
  END IF;
END
$test$;
ROLLBACK;
