BEGIN;

CREATE TABLE private.daily_exercise_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  study_date date NOT NULL,
  used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (user_id,study_date)
);

-- A trusted importer can exempt only its own event in the current transaction.
-- Neither request metadata nor a caller-settable GUC confers this privilege.
CREATE TABLE private.guest_exercise_permits (
  transaction_id xid8 NOT NULL,
  user_id uuid NOT NULL,
  event_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,user_id,event_id)
);
ALTER TABLE private.daily_exercise_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.guest_exercise_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.daily_exercise_usage, private.guest_exercise_permits
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE FUNCTION private.begin_guest_exercise(p_user_id uuid,p_client_event_id uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
  INSERT INTO private.guest_exercise_permits VALUES(pg_current_xact_id(),p_user_id,p_client_event_id);
$$;
CREATE FUNCTION private.end_guest_exercise(p_user_id uuid,p_client_event_id uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
  DELETE FROM private.guest_exercise_permits
  WHERE transaction_id=pg_current_xact_id() AND user_id=p_user_id AND event_id=p_client_event_id;
$$;

CREATE FUNCTION private.daily_exercise_window(p_user uuid)
RETURNS TABLE(cap integer,day_key date,resets_at timestamptz)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  moment timestamptz := private.training_reference_now_v1();
  zone_name text;
BEGIN
  SELECT daily_limit INTO cap FROM private.access_policy WHERE singleton AND commercial_enabled;
  IF cap IS NULL OR private.effective_learning_tier_v1(p_user,moment) <> 'free' THEN RETURN; END IF;
  zone_name := private.training_user_timezone_v1(p_user);
  day_key := private.training_study_day_date_v1(moment,zone_name);
  resets_at := (day_key+1 + time '04:00') AT TIME ZONE zone_name;
  RETURN NEXT;
END;
$$;

CREATE FUNCTION private.daily_exercise_allowance(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('limit',w.cap,'used',coalesce(u.used,0),
    'remaining',greatest(0,w.cap-coalesce(u.used,0)),'resetsAt',w.resets_at)
  FROM private.daily_exercise_window(p_user) w
  LEFT JOIN private.daily_exercise_usage u ON u.user_id=p_user AND u.study_date=w.day_key;
$$;

CREATE FUNCTION public.get_daily_exercise_allowance()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE learner uuid := auth.uid();
BEGIN
  IF learner IS NULL OR NOT coalesce(private.admission_allowed(learner),false) THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  RETURN private.daily_exercise_allowance(learner);
END;
$$;
REVOKE ALL ON FUNCTION public.get_daily_exercise_allowance()
  FROM PUBLIC,anon,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.get_daily_exercise_allowance() TO authenticated;

CREATE FUNCTION private.charge_daily_exercise(p_user uuid,p_event text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE w record;
BEGIN
  SELECT * INTO w FROM private.daily_exercise_window(p_user);
  IF NOT FOUND THEN RETURN; END IF;
  IF p_event IS NOT NULL AND EXISTS (
    SELECT FROM private.guest_exercise_permits WHERE transaction_id=pg_current_xact_id()
      AND user_id=p_user AND event_id::text=p_event
  ) THEN RETURN; END IF;
  -- ON CONFLICT checks the current row after waiting for another device.
  INSERT INTO private.daily_exercise_usage AS usage(user_id,study_date,used)
    VALUES(p_user,w.day_key,1)
  ON CONFLICT (user_id,study_date) DO UPDATE SET used=usage.used+1 WHERE usage.used<w.cap;
  IF NOT FOUND THEN RAISE EXCEPTION 'daily_exercise_limit_reached'; END IF;
END;
$$;

-- Existing action receipts short-circuit replays before insertion. Any error
-- later in the action rolls the event and its charge back together.
CREATE FUNCTION private.meter_training_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.action='start-learning' OR (NEW.action IN ('review-card','review-exercise')
    AND NEW.result IN ('fail','hard','success','easy')) THEN
    PERFORM private.charge_daily_exercise(NEW.user_id,NEW.client_event_id::text);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER daily_exercise_meter AFTER INSERT ON public.user_card_action_events
FOR EACH ROW EXECUTE FUNCTION private.meter_training_event();
CREATE TRIGGER daily_exercise_meter AFTER INSERT ON public.user_training_exercise_action_events
FOR EACH ROW EXECUTE FUNCTION private.meter_training_event();

-- Legacy direct calls have no action event. Preserve the existing early
-- returns for duplicate turns. The event-producing legacy orchestration
-- uses the same implementation without the direct-call charge.
DO $legacy$
DECLARE
  routine regprocedure;
  body text;
  name text;
  marker text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.handle_card_review(uuid,uuid,text,text,uuid)'::regprocedure,
    'public.start_learning_entry_card(uuid,uuid,text)'::regprocedure
  ] LOOP
    SELECT proname INTO name FROM pg_proc WHERE oid=routine;
    body := pg_get_functiondef(routine);
    marker := E'\nEND;\n$function$';
    IF cardinality(string_to_array(body,marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected direct action body in %',routine;
    END IF;
    EXECUTE replace(body,'FUNCTION public.'||name||'(', 'FUNCTION private.unmetered_'||name||'(');
    EXECUTE replace(body,marker,E'\n    PERFORM private.charge_daily_exercise(p_user_id,NULL);'||marker);
  END LOOP;
  routine := 'public.perform_platform_card_action(uuid,uuid,text,text,text,uuid,text,jsonb)'::regprocedure;
  body := pg_get_functiondef(routine);
  FOREACH name IN ARRAY ARRAY['handle_card_review','start_learning_entry_card'] LOOP
    marker := 'PERFORM '||name||'(';
    IF cardinality(string_to_array(body,marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected nested action in %',routine;
    END IF;
    body := replace(body,marker,'PERFORM private.unmetered_'||name||'(');
  END LOOP;
  EXECUTE body;
END;
$legacy$;

-- Keep request hashes and original session-size preferences intact. Limit the
-- materialised queue only, including unbounded and replanned meaning sessions.
DO $plans$
DECLARE
  routine regprocedure;
  body text;
  marker text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_session_members_v1(uuid,text[],uuid,text,text,jsonb,text,integer,text[],uuid[])'::regprocedure
  ] LOOP
    body := pg_get_functiondef(routine);
    marker := 'CASE WHEN p_session_size = ''all-due-today'' THEN NULL';
    IF cardinality(string_to_array(body,marker)) <> 2 THEN RAISE EXCEPTION 'Unexpected plan in %',routine; END IF;
    body := replace(body,marker,'least((private.daily_exercise_allowance(p_user_id)->>''remaining'')::integer, '||marker);
    EXECUTE replace(body,'END AS requested_total','END) AS requested_total');
  END LOOP;
  FOREACH routine IN ARRAY ARRAY[
    'private.start_platform_v2_idiom_training_session_v1(uuid,text,text,uuid)'::regprocedure,
    'private.start_platform_v2_idiom_training_session_v2(uuid,text,text,uuid,uuid,text,text,jsonb,integer)'::regprocedure,
    'private.start_platform_v2_translation_training_session_v1(uuid,text,uuid)'::regprocedure,
    'private.start_platform_v2_translation_training_session_v2(uuid,text,uuid,uuid,text,text,jsonb,integer)'::regprocedure
  ] LOOP
    body := pg_get_functiondef(routine);
    marker := 'INSERT INTO public.training_sessions';
    IF cardinality(string_to_array(body,marker)) <> 2 THEN RAISE EXCEPTION 'Unexpected start in %',routine; END IF;
    EXECUTE replace(body,marker,$cap$
      v_requested_total := least(v_requested_total,
        (private.daily_exercise_allowance(p_user_id)->>'remaining')::integer);
      IF v_requested_total=0 THEN RAISE EXCEPTION 'daily_exercise_limit_reached'; END IF;
      INSERT INTO public.training_sessions$cap$);
  END LOOP;
END;
$plans$;

REVOKE ALL ON FUNCTION private.begin_guest_exercise(uuid,uuid),private.end_guest_exercise(uuid,uuid),
  private.daily_exercise_window(uuid),private.daily_exercise_allowance(uuid),
  private.charge_daily_exercise(uuid,text),private.meter_training_event(),
  private.unmetered_handle_card_review(uuid,uuid,text,text,uuid),
  private.unmetered_start_learning_entry_card(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
-- One charge per committed game receipt. Corrections never create receipts.
CREATE TABLE private.daily_game_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  study_date date NOT NULL,
  used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (user_id,study_date)
);
ALTER TABLE private.daily_game_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.daily_game_usage FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

CREATE FUNCTION private.game_window(p_user uuid)
RETURNS TABLE(cap integer,day_key date,resets_at timestamptz)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  moment timestamptz := private.training_reference_now_v1();
  zone_name text;
BEGIN
  SELECT game_daily_limit INTO cap FROM private.access_policy WHERE singleton AND commercial_enabled;
  IF cap IS NULL OR private.effective_learning_tier_v1(p_user,moment) <> 'free' THEN RETURN; END IF;
  zone_name := private.training_user_timezone_v1(p_user);
  day_key := private.training_study_day_date_v1(moment,zone_name);
  resets_at := (day_key+1 + time '04:00') AT TIME ZONE zone_name;
  RETURN NEXT;
END;
$$;

CREATE FUNCTION private.game_budget(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('limit',w.cap,'used',coalesce(u.used,0),
    'remaining',greatest(0,w.cap-coalesce(u.used,0)),'resetsAt',w.resets_at)
  FROM private.game_window(p_user) w
  LEFT JOIN private.daily_game_usage u ON u.user_id=p_user AND u.study_date=w.day_key;
$$;

CREATE FUNCTION private.meter_game_answer()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE w record;
BEGIN
  SELECT * INTO w FROM private.game_window(NEW.user_id);
  IF FOUND THEN
    INSERT INTO private.daily_game_usage AS usage VALUES (NEW.user_id,w.day_key,1)
    ON CONFLICT (user_id,study_date) DO UPDATE SET used=usage.used+1 WHERE usage.used<w.cap;
    IF NOT FOUND THEN RAISE EXCEPTION 'daily_game_limit_reached' USING ERRCODE='PT429'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER daily_game_meter AFTER INSERT ON private.word_games_answers
FOR EACH ROW EXECUTE FUNCTION private.meter_game_answer();

-- Keep the existing session checks, turn lock and replay protocol. The budget
-- travels with the response but is never persisted inside the progress blob.
ALTER FUNCTION public.word_games_progress_v1() SET SCHEMA private;
ALTER FUNCTION public.word_games_answer_v1(uuid,text,text,text) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.word_games_progress_v1(), private.word_games_answer_v1(uuid,text,text,text),
  private.game_window(uuid),private.game_budget(uuid),private.meter_game_answer()
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

CREATE FUNCTION public.word_games_progress_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE snapshot jsonb := private.word_games_progress_v1();
BEGIN
  RETURN snapshot || jsonb_strip_nulls(jsonb_build_object('allowance',private.game_budget((SELECT auth.uid()))));
END;
$$;

CREATE FUNCTION public.word_games_answer_v1(
  p_attempt_id uuid, p_question_id text, p_skill_key text, p_result text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE snapshot jsonb;
BEGIN
  snapshot := private.word_games_answer_v1(p_attempt_id,p_question_id,p_skill_key,p_result);
  RETURN snapshot || jsonb_strip_nulls(jsonb_build_object('allowance',private.game_budget((SELECT auth.uid()))));
END;
$$;
REVOKE ALL ON FUNCTION public.word_games_progress_v1(), public.word_games_answer_v1(uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.word_games_progress_v1(),public.word_games_answer_v1(uuid,text,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
