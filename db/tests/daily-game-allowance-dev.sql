-- Existing local QA session only. All progress and configuration roll back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL training.test_reference_now = '2026-03-29 01:59:59+00';
DO $test$
DECLARE
  learner uuid;
  claims jsonb;
  attempt uuid := gen_random_uuid();
  skill text := 'g1-' || replace(gen_random_uuid()::text,'-','');
  response jsonb;
  exercises jsonb;
BEGIN
  SELECT u.id, jsonb_build_object('sub',u.id,'session_id',s.id,'role','authenticated')
  INTO learner,claims FROM auth.users u JOIN auth.sessions s ON u.id=s.user_id
  CROSS JOIN private.api_session_boundary b
  WHERE u.email='test@2000nl.test' AND u.raw_app_meta_data->>'is_qa_test_user'='true'
    AND s.created_at>=b.sessions_not_before AND (s.not_after IS NULL OR s.not_after>now())
    AND NOT EXISTS (SELECT FROM public.connected_client_sessions cs WHERE cs.auth_session_id=s.id)
  ORDER BY s.created_at DESC LIMIT 1;
  ASSERT learner IS NOT NULL;
  PERFORM set_config('request.jwt.claims',claims::text,true);
  ASSERT NOT has_function_privilege('authenticated','private.word_games_answer_v1(uuid,text,text,text)','execute');
  ASSERT NOT has_table_privilege('authenticated','private.daily_game_usage','select,update,insert');
  UPDATE public.user_settings SET training_schedule_timezone='Europe/Amsterdam',subscription_tier='free' WHERE user_id=learner;
  PERFORM public.set_access_policy('{"commercialEnabled":true,"gameDailyLimit":2,"dailyLimit":7}','game test');
  exercises:=private.daily_exercise_allowance(learner);
  ASSERT public.word_games_progress_v1()->'allowance' @> '{"remaining":2}';
  response:=public.word_games_answer_v1(attempt,'one',skill,'miss');
  ASSERT response->'allowance' @> '{"used":1,"remaining":1}',response;
  ASSERT public.word_games_answer_v1(attempt,'one',skill,'miss')=response;
  response:=public.word_games_answer_v1(gen_random_uuid(),'two',skill,'yes');
  ASSERT response->'allowance' @> '{"used":2,"remaining":0}';
  BEGIN
    PERFORM public.word_games_answer_v1(gen_random_uuid(),'three',skill,'hint');
    RAISE EXCEPTION 'third answer accepted';
  EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
  ASSERT public.word_games_progress_v1()=response;
  ASSERT private.daily_exercise_allowance(learner)=exercises;
  PERFORM public.set_access_policy('{"gameDailyLimit":4}','raise');
  ASSERT private.game_budget(learner) @> '{"used":2,"remaining":2}';
  PERFORM public.set_access_policy('{"commercialEnabled":false}','self-hosted');
  ASSERT NOT (public.word_games_answer_v1(gen_random_uuid(),'three',skill,'hint') ? 'allowance');
  ASSERT private.daily_exercise_allowance(learner) IS NULL;
  PERFORM public.set_access_policy('{"commercialEnabled":true}','restore');
  UPDATE public.user_settings SET subscription_tier='premium' WHERE user_id=learner;
  ASSERT NOT (public.word_games_answer_v1(gen_random_uuid(),'four',skill,'yes') ? 'allowance');
  UPDATE public.user_settings SET subscription_tier='free' WHERE user_id=learner;
  ASSERT private.game_budget(learner) @> '{"used":2,"remaining":2}';
  PERFORM set_config('training.test_reference_now','2026-03-29 02:00:00+00',true);
  ASSERT private.game_budget(learner) @> '{"used":0,"remaining":4}';
END;
$test$;
ROLLBACK;
