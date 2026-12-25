DO $probe$
DECLARE routine regprocedure;
BEGIN
  IF public.get_access_policy() IS NULL
    OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.word_entries'::regclass AND tgname='track_personal_meaning_usage')
    OR (SELECT count(*) FROM pg_trigger WHERE tgname='daily_exercise_meter' AND tgenabled='O'
      AND tgrelid IN ('public.user_card_action_events'::regclass,'public.user_training_exercise_action_events'::regclass)) <> 2
    OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgname='daily_game_meter' AND tgenabled='O'
      AND tgrelid='private.word_games_answers'::regclass)
    OR NOT has_function_privilege('authenticated','public.get_daily_exercise_allowance()','execute')
    OR has_function_privilege('anon','public.get_daily_exercise_allowance()','execute') THEN
    RAISE EXCEPTION 'Exercise metering or policy contract missing';
  END IF;
  FOREACH routine IN ARRAY ARRAY[
    'public.get_access_policy()'::regprocedure,
    'public.set_access_policy(jsonb,text,text)'::regprocedure,
    'public.guest_collection_media(text,text,uuid,text)'::regprocedure,
    'public.guest_adopt_translation(text,uuid,text,text)'::regprocedure,
    'public.guest_restart_trial(text,text)'::regprocedure,
    'public.guest_meter_trial(text,uuid)'::regprocedure,
    'public.guest_meter_trial_v2(text,uuid,text)'::regprocedure,
    'public.guest_library(text,text)'::regprocedure,
    'public.guest_game(text,text,integer,uuid,integer)'::regprocedure,
    'public.guest_trial(text,text,integer,uuid,integer)'::regprocedure,
    'public.resolve_trial_collection(text,text,uuid,boolean)'::regprocedure,
    'public.resolve_trial_collection_v2(text,text,uuid,boolean,text)'::regprocedure
  ] LOOP
    IF NOT has_function_privilege('service_role',routine,'EXECUTE')
      OR has_function_privilege('anon',routine,'EXECUTE')
      OR has_function_privilege('authenticated',routine,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected access policy RPC grants on %',routine;
    END IF;
  END LOOP;
END
$probe$;
