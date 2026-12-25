-- Disposable local database with migration 465 and the guest restart patch.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
DO $test$
DECLARE
  learner_a uuid:=gen_random_uuid();
  learner_b uuid:=gen_random_uuid();
  dictionary uuid;
  collection uuid;
  overlap uuid;
  topic constant text:='guest-restart-test';
  other_topic constant text:='guest-restart-overlap';
  original constant text:=repeat('1',64);
  resumed constant text:=repeat('2',64);
  final_trial constant text:=repeat('3',64);
  rejected constant text:=repeat('4',64);
  expired constant text:=repeat('5',64);
  short_lived constant text:=repeat('6',64);
  extended constant text:=repeat('7',64);
  study_day date:=private.training_study_day_date_v1(now(),'UTC');
  reset_at timestamptz:=(study_day+1+time '04:00') AT TIME ZONE 'UTC';
  training jsonb;
  game jsonb;
  receipt jsonb;
  old_expiry timestamptz;
  first_card uuid;
  step_no integer;
BEGIN
  INSERT INTO auth.users(id) VALUES(learner_a),(learner_b);
  INSERT INTO public.languages(code,name) VALUES('nl','Nederlands') ON CONFLICT DO NOTHING;
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,publication_state,minimum_subscription_tier)
    VALUES('nl',topic,'Guest restart fixture','curated','system','general','free') RETURNING id INTO dictionary;
  INSERT INTO public.word_lists(language_code,slug,name) VALUES('nl',topic,'First topic') RETURNING id INTO collection;
  INSERT INTO public.word_lists(language_code,slug,name) VALUES('nl',other_topic,'Second topic') RETURNING id INTO overlap;
  INSERT INTO private.guest_collections VALUES(topic,collection,'A1',21),(other_topic,overlap,'A1',21);
  WITH entries AS (
    INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,source_rank,raw)
      SELECT dictionary,'nl','restart-fixture-'||i,'zn',i,jsonb_build_object('definition','Definition '||i)
      FROM generate_series(1,21) i
      RETURNING id,source_rank
  )
  INSERT INTO public.word_list_items(list_id,word_id,rank)
    SELECT collection,id,source_rank FROM entries UNION ALL
    SELECT overlap,id,source_rank FROM entries;
  INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition)
    SELECT i.list_id,i.rank,e.id,e.headword,e.raw->>'definition'
    FROM public.word_list_items i JOIN public.word_entries e ON e.id=i.word_id
    WHERE i.list_id IN (collection,overlap);
  UPDATE private.access_policy SET commercial_enabled=true,guests_enabled=true,daily_limit=20,game_daily_limit=20;

  ASSERT NOT has_function_privilege('anon','public.guest_restart_trial(text,text)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.guest_restart_trial(text,text)','execute');
  ASSERT has_function_privilege('service_role','public.guest_restart_trial(text,text)','execute');

  training:=public.guest_trial(topic,original,NULL,NULL,NULL);
  first_card:=(training#>>'{card,id}')::uuid;
  ASSERT first_card IS NOT NULL;
  ASSERT public.guest_restart_trial(original,resumed)='{"restarted":false}'::jsonb;
  ASSERT public.guest_restart_trial(NULL,resumed)='{"restarted":false}'::jsonb;
  FOR step_no IN 1..19 LOOP
    training:=public.guest_trial(topic,original,step_no,(training#>>'{card,id}')::uuid,0);
    game:=public.guest_game(topic,original,NULL,NULL,1);
    game:=public.guest_game(topic,original,step_no,(game#>>'{questions,0,id}')::uuid,1);
  END LOOP;
  ASSERT training->'allowance' @> '{"used":19,"remaining":1}';
  ASSERT game->'allowance' @> '{"used":19,"remaining":1}';

  PERFORM public.guest_meter_trial(original,learner_a);
  ASSERT private.daily_exercise_allowance(learner_a) @> '{"used":19}';
  ASSERT private.game_budget(learner_a) @> '{"used":19}';
  SELECT expires_at INTO STRICT old_expiry FROM private.guest_sessions WHERE digest=original;
  ASSERT public.guest_restart_trial(original,original)='{"restarted":false}'::jsonb;
  receipt:=public.guest_restart_trial(original,resumed);
  ASSERT receipt=jsonb_build_object('restarted',true,'expiresAt',greatest(old_expiry,reset_at));
  ASSERT public.guest_restart_trial(original,resumed)=receipt;
  ASSERT public.guest_restart_trial(original,rejected)='{"restarted":false}'::jsonb;
  ASSERT NOT EXISTS(SELECT FROM private.guest_sessions WHERE digest=rejected);
  ASSERT NOT EXISTS(SELECT FROM private.guest_reviews WHERE digest=resumed);
  ASSERT NOT EXISTS(SELECT FROM private.guest_game_answers WHERE digest=resumed);
  ASSERT public.guest_trial(topic,original,NULL,NULL,NULL)->>'error'='login_required';
  ASSERT public.resolve_trial_collection(topic,original,learner_b,false) @> '{"completed":0,"gameCompleted":0}';
  ASSERT public.resolve_trial_collection(topic,resumed,learner_b,false) @> '{"completed":0,"gameCompleted":0}';

  training:=public.guest_trial(topic,resumed,NULL,NULL,NULL);
  ASSERT training @> '{"completed":0,"started":0,"startedToday":0,"allowance":{"used":19,"remaining":1}}';
  ASSERT (training#>>'{card,id}')::uuid=first_card;
  ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.guest_library(topic,resumed)->'words') w
    WHERE w @> '{"started":true}');
  game:=public.guest_game(other_topic,resumed,NULL,NULL,5);
  ASSERT game @> '{"completed":0,"allowance":{"used":19,"remaining":1}}';
  ASSERT jsonb_array_length(game->'questions')=1;
  ASSERT public.guest_trial(topic,resumed,1,first_card,0) @>
    '{"completed":1,"allowance":{"used":20,"remaining":0},"card":null}';
  ASSERT public.guest_trial(other_topic,resumed,NULL,NULL,NULL) @>
    '{"allowance":{"used":20,"remaining":0},"card":null}';
  ASSERT public.guest_game(other_topic,resumed,1,(game#>>'{questions,0,id}')::uuid,1) @>
    '{"completed":1,"allowance":{"used":20,"remaining":0},"questions":null}';
  ASSERT public.guest_game(topic,resumed,NULL,NULL,1) @> '{"allowance":{"used":20,"remaining":0},"questions":null}';

  -- A second account transfers one new event per family. It never inherits A's history or charge.
  ASSERT public.resolve_trial_collection(topic,resumed,learner_b,false) @> '{"completed":1,"gameCompleted":1}';
  PERFORM public.guest_meter_trial(resumed,learner_b);
  PERFORM public.guest_meter_trial(resumed,learner_b);
  ASSERT private.daily_exercise_allowance(learner_b) @> '{"used":1}';
  ASSERT private.game_budget(learner_b) @> '{"used":1}';
  ASSERT private.daily_exercise_allowance(learner_a) @> '{"used":19}';
  ASSERT private.game_budget(learner_a) @> '{"used":19}';
  ASSERT public.guest_restart_trial(original,resumed)='{"restarted":false}'::jsonb;
  ASSERT public.guest_restart_trial(resumed,original)='{"restarted":false}'::jsonb;
  ASSERT public.guest_restart_trial(resumed,final_trial) @> '{"restarted":true}';
  ASSERT public.guest_trial(topic,final_trial,NULL,NULL,NULL) @>
    '{"completed":0,"started":0,"allowance":{"used":20,"remaining":0},"card":null}';
  ASSERT public.guest_game(topic,final_trial,NULL,NULL,1) @>
    '{"completed":0,"allowance":{"used":20,"remaining":0},"questions":null}';

  -- The carryover is ignored at the next study day. It is also ignored while
  -- commercial flags are disabled without discarding it.
  UPDATE private.access_policy SET commercial_enabled=false;
  ASSERT public.guest_trial(topic,final_trial,NULL,NULL,NULL)->'allowance'='null'::jsonb;
  ASSERT jsonb_array_length(public.guest_game(topic,final_trial,NULL,NULL,2)->'questions')=2;
  UPDATE private.access_policy SET commercial_enabled=true;
  UPDATE private.guest_sessions SET carryover_study_day=study_day-1 WHERE digest=final_trial;
  ASSERT public.guest_trial(topic,final_trial,NULL,NULL,NULL)#>>'{allowance,used}'='0';
  ASSERT public.guest_game(topic,final_trial,NULL,NULL,1)#>>'{allowance,used}'='0';

  INSERT INTO private.guest_sessions(digest,expires_at,metered_by) VALUES
    (expired,now()-interval '1 second',learner_a),
    (short_lived,now()+(reset_at-now())/2,learner_a);
  ASSERT public.guest_restart_trial(expired,rejected)='{"restarted":false}'::jsonb;
  ASSERT public.guest_restart_trial(short_lived,extended)=jsonb_build_object('restarted',true,'expiresAt',reset_at);
  ASSERT public.guest_trial(topic,extended,NULL,NULL,NULL)#>>'{allowance,used}'='0';
END $test$;
ROLLBACK;
