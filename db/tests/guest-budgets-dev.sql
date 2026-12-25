-- Disposable local database with migration 465 applied.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
DO $test$
DECLARE
  learner uuid:=gen_random_uuid();
  games_learner uuid:=gen_random_uuid();
  dictionary uuid;
  collection uuid;
  overlap uuid;
  topic constant text:='guest-budget-test';
  other_topic constant text:='guest-budget-overlap';
  token constant text:=repeat('d',64);
  games_token constant text:=repeat('e',64);
  training jsonb;
  game jsonb;
  receipt jsonb;
  card uuid;
  prior_card uuid;
  expected_next uuid;
  scenario record;
  signup_learner uuid;
  signup_digest text;
  expected_budget jsonb;
  expected_reset timestamptz;
BEGIN
  INSERT INTO auth.users(id,created_at) VALUES(learner,now()),(games_learner,now());
  INSERT INTO public.languages(code,name) VALUES('nl','Nederlands') ON CONFLICT DO NOTHING;
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,publication_state,minimum_subscription_tier)
    VALUES('nl',topic,'Guest budget fixture','curated','system','general','free') RETURNING id INTO dictionary;
  INSERT INTO public.word_lists(language_code,slug,name) VALUES('nl',topic,'First topic') RETURNING id INTO collection;
  INSERT INTO public.word_lists(language_code,slug,name) VALUES('nl',other_topic,'Second topic') RETURNING id INTO overlap;
  INSERT INTO private.guest_collections VALUES(topic,collection,'A1',22),(other_topic,overlap,'A1',22);
  WITH entries AS (
    INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,source_rank,raw)
      SELECT dictionary,'nl','budget-fixture-'||i,'zn',i,jsonb_build_object('definition','Definition '||i)
      FROM generate_series(1,22) i
      RETURNING id,source_rank
  )
  INSERT INTO public.word_list_items(list_id,word_id,rank)
    SELECT collection,id,source_rank FROM entries UNION ALL
    SELECT overlap,id,source_rank FROM entries;
  INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition)
    SELECT i.list_id,i.rank,e.id,e.headword,e.raw->>'definition'
    FROM public.word_list_items i JOIN public.word_entries e ON e.id=i.word_id
    WHERE i.list_id IN (collection,overlap);
  SELECT id INTO STRICT expected_next FROM private.guest_cards WHERE collection_id=collection AND position=21;
  UPDATE private.access_policy SET commercial_enabled=true,guests_enabled=true,daily_limit=20,game_daily_limit=20;

  training:=public.guest_trial(topic,token,NULL,NULL,NULL);
  ASSERT training->'allowance' @> '{"limit":20,"used":0,"remaining":20}';
  FOR n IN 1..20 LOOP
    card:=(training#>>'{card,id}')::uuid;
    ASSERT card IS NOT NULL;
    training:=public.guest_trial(topic,token,n,card,0);
    ASSERT training#>>'{allowance,remaining}'=(20-n)::text;
    ASSERT public.guest_trial(topic,token,n,card,0)->>'error'='stale_step';
    IF n IN (5,15,19) THEN
      ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)=training;
      ASSERT public.guest_trial(other_topic,token,NULL,NULL,NULL)#>>'{allowance,used}'=n::text;
    END IF;
  END LOOP;
  ASSERT training->'card'='null'::jsonb;
  ASSERT public.guest_trial(other_topic,token,NULL,NULL,NULL)#>>'{allowance,remaining}'='0';

  FOR n IN 1..20 LOOP
    -- Change publication after 15 questions to prove the budget is browser-wide.
    game:=public.guest_game(CASE WHEN n<=15 THEN topic ELSE other_topic END,token,NULL,NULL,15);
    ASSERT game#>>'{allowance,remaining}'=(21-n)::text;
    ASSERT jsonb_array_length(game->'questions')=least(15,21-n);
    card:=(game#>>'{questions,0,id}')::uuid;
    ASSERT card IS NOT NULL;
    IF n<=15 THEN
      game:=public.guest_game(topic,token,n,card,1);
      ASSERT public.guest_game(topic,token,n,card,1)->>'error'='stale_step';
    ELSE
      game:=public.guest_game(other_topic,token,n,card,1);
      ASSERT public.guest_game(other_topic,token,n,card,1)->>'error'='stale_step';
    END IF;
    ASSERT game#>>'{allowance,used}'=n::text;
    ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)=training;
  END LOOP;
  ASSERT public.guest_game(topic,token,NULL,NULL,15) @>
    '{"completed":20,"questions":null,"allowance":{"used":20,"remaining":0}}';

  -- A temporary policy pause permits further work and preserves the earlier records.
  UPDATE private.access_policy SET commercial_enabled=false;
  training:=public.guest_trial(topic,token,NULL,NULL,NULL);
  ASSERT training->'allowance'='null'::jsonb AND training#>>'{card,id}'=expected_next::text;
  game:=public.guest_game(topic,token,NULL,NULL,15);
  ASSERT game->'allowance'='null'::jsonb AND jsonb_array_length(game->'questions')=15;
  ASSERT private.daily_exercise_allowance(learner) IS NULL AND private.game_budget(learner) IS NULL;
  UPDATE private.access_policy SET commercial_enabled=true;

  -- Login preserves existing Free usage, even when the sum exceeds a cap.
  INSERT INTO private.daily_exercise_usage(user_id,study_date,used)
    SELECT learner,day_key,3 FROM private.daily_exercise_window(learner);
  INSERT INTO private.daily_game_usage(user_id,study_date,used)
    SELECT learner,day_key,4 FROM private.game_window(learner);
  ASSERT public.resolve_trial_collection(topic,token,learner,false) @> '{"completed":20,"gameCompleted":20}';
  ASSERT public.guest_meter_trial_v2(token,learner,'Europe/Amsterdam')='{"metered":true}'::jsonb;
  ASSERT private.training_user_timezone_v1(learner)='UTC';
  ASSERT public.guest_meter_trial(token,learner)='{"metered":true}'::jsonb;
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='login_required';
  ASSERT public.guest_game(other_topic,token,NULL,NULL,15)->>'error'='login_required';
  ASSERT public.guest_library(topic,token)->>'error'='login_required';
  ASSERT private.daily_exercise_allowance(learner) @> '{"used":23,"remaining":0}';
  ASSERT private.game_budget(learner) @> '{"used":24,"remaining":0}';
  ASSERT NOT EXISTS (SELECT FROM public.user_card_action_events WHERE user_id=learner);
  ASSERT private.claimed_guest_successor(learner,collection) IS NULL;
  receipt:=public.resolve_trial_collection(topic,token,learner,true);
  ASSERT (receipt->>'saved')::integer+(receipt->>'skipped')::integer=20;
  ASSERT public.resolve_trial_collection(other_topic,token,learner,true)=receipt;
  ASSERT public.resolve_trial_collection(other_topic,token,games_learner,true) @> '{"saved":0,"skipped":0}';
  ASSERT private.daily_exercise_allowance(learner) @> '{"used":23,"remaining":0}';
  ASSERT private.game_budget(learner) @> '{"used":24,"remaining":0}';

  -- Game-only claims charge the current day once and do not create training history.
  PERFORM public.guest_trial(topic,games_token,NULL,NULL,NULL);
  game:=public.guest_game(topic,games_token,NULL,NULL,15);
  prior_card:=(game#>>'{questions,0,id}')::uuid;
  PERFORM public.guest_game(topic,games_token,1,prior_card,1);
  UPDATE private.guest_game_answers SET accepted_at=now()-interval '36 hours' WHERE digest=games_token;
  game:=public.guest_game(topic,games_token,NULL,NULL,15);
  ASSERT game @> '{"completed":1,"allowance":{"used":0,"remaining":20}}';
  card:=(game#>>'{questions,0,id}')::uuid;
  ASSERT card IS NOT NULL AND card<>prior_card;
  PERFORM public.guest_game(topic,games_token,2,card,1);
  ASSERT public.resolve_trial_collection(topic,games_token,games_learner,false) @>
    '{"completed":0,"gameCompleted":2}';
  ASSERT public.resolve_trial_collection(topic,games_token,games_learner,true)='{"saved":0,"skipped":0}'::jsonb;
  ASSERT public.resolve_trial_collection(other_topic,games_token,games_learner,true)='{"saved":0,"skipped":0}'::jsonb;
  ASSERT private.game_budget(games_learner) @> '{"used":1,"remaining":19}';
  ASSERT private.daily_exercise_allowance(games_learner) @> '{"used":0,"remaining":20}';
  ASSERT NOT EXISTS (SELECT FROM public.user_card_action_events WHERE user_id=games_learner);

  -- An invalid zone must keep the seeded UTC schedule even for a fresh Free account.
  signup_learner:=gen_random_uuid();
  signup_digest:=repeat('f',64);
  INSERT INTO private.guest_sessions(digest) VALUES(signup_digest);
  INSERT INTO auth.users(id,created_at) VALUES(signup_learner,now());
  ASSERT public.guest_meter_trial_v2(signup_digest,signup_learner,'Europe/Invented')='{"metered":true}'::jsonb;
  ASSERT private.training_user_timezone_v1(signup_learner)='UTC';

  -- Both call orders must use local 04:00 before charging, including winter,
  -- summer and a full 20+20 trial. Seed receipt times around the exact boundary.
  FOR scenario IN SELECT * FROM (VALUES
    ('2026-12-25 03:00:00+00'::timestamptz,false,1),
    ('2026-07-25 02:00:00+00'::timestamptz,true,1),
    ('2026-12-25 03:00:00+00'::timestamptz,false,20)
  ) AS fixture(boundary,claim_first,expected_used) LOOP
    signup_learner:=gen_random_uuid();
    signup_digest:=replace(signup_learner::text,'-','')||repeat('0',32);
    PERFORM set_config('training.test_reference_now',(scenario.boundary+interval '30 minutes')::text,true);
    INSERT INTO private.guest_sessions(digest,opened_at)
      VALUES(signup_digest,scenario.boundary-interval '1 hour');
    INSERT INTO auth.users(id,created_at)
      VALUES(signup_learner,scenario.boundary+interval '15 minutes');
    ASSERT private.training_user_timezone_v1(signup_learner)='UTC';

    INSERT INTO private.guest_reviews(digest,step,card_id,entry_id,rating,accepted_at)
      SELECT signup_digest,position,id,entry_id,0,
        CASE WHEN position=1 AND scenario.expected_used=1 THEN scenario.boundary-interval '1 second'
          ELSE scenario.boundary END
      FROM private.guest_cards WHERE collection_id=collection
        AND position<=greatest(2,scenario.expected_used);
    INSERT INTO private.guest_game_answers(digest,step,card_id,collection_id,accepted_at)
      SELECT digest,step,card_id,collection,accepted_at FROM private.guest_reviews WHERE digest=signup_digest;

    IF scenario.claim_first THEN
      receipt:=public.resolve_trial_collection_v2(topic,signup_digest,signup_learner,true,'Europe/Amsterdam');
    ELSE
      ASSERT public.guest_meter_trial_v2(signup_digest,signup_learner,'Europe/Amsterdam')='{"metered":true}'::jsonb;
      expected_budget:=jsonb_build_object('used',scenario.expected_used,'remaining',20-scenario.expected_used);
      ASSERT private.daily_exercise_allowance(signup_learner) @> expected_budget;
      ASSERT private.game_budget(signup_learner) @> expected_budget;
      receipt:=public.resolve_trial_collection(topic,signup_digest,signup_learner,true);
    END IF;
    ASSERT (receipt->>'saved')::integer+(receipt->>'skipped')::integer=greatest(2,scenario.expected_used);
    ASSERT public.resolve_trial_collection_v2(topic,signup_digest,signup_learner,true,'America/New_York')=receipt;
    ASSERT public.guest_meter_trial_v2(signup_digest,signup_learner,'America/New_York')='{"metered":true}'::jsonb;

    expected_reset:=scenario.boundary+interval '24 hours';
    expected_budget:=jsonb_build_object('limit',20,'used',scenario.expected_used,
      'remaining',20-scenario.expected_used,'resetsAt',expected_reset);
    ASSERT private.training_user_timezone_v1(signup_learner)='Europe/Amsterdam';
    ASSERT private.daily_exercise_allowance(signup_learner)=expected_budget;
    ASSERT private.game_budget(signup_learner)=expected_budget;

    -- Exercise the same timezone synchronization trigger as a successful Train start.
    INSERT INTO public.training_sessions(user_id,session_size,card_type_ids,card_filter,training_filter)
      VALUES(signup_learner,'5',ARRAY['word-to-definition'],'both','{"timezone":"Europe/Amsterdam"}');
    ASSERT private.daily_exercise_allowance(signup_learner)=expected_budget;
    ASSERT private.game_budget(signup_learner)=expected_budget;
  END LOOP;
END $test$;
ROLLBACK;
