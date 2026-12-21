-- Run with psql against the local games preview after migration 444.
-- Reuse an existing signed-in QA session. Every test answer rolls back.
\set ON_ERROR_STOP on
SELECT :'HOST' = '127.0.0.1' AND :'PORT' = '59322'
       AND current_database() = 'postgres' AS word_games_local \gset
\if :word_games_local
\else
  DO $$ BEGIN RAISE EXCEPTION 'This script requires the local games preview database'; END $$;
\endif

BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL TIME ZONE 'Pacific/Honolulu';
SET LOCAL lock_timeout = '4s';

DO $$
DECLARE
  tab regclass;
  rpc regprocedure;
  claims jsonb;
  role_name text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['private.word_games_progress'::regclass, 'private.word_games_answers'::regclass] LOOP
    ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = tab), 'missing RLS';
    ASSERT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tab AND contype = 'f'
                   AND confrelid = 'auth.users'::regclass AND confdeltype = 'c'), 'missing user cascade';
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      ASSERT NOT has_table_privilege(role_name, tab, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
      ASSERT NOT has_any_column_privilege(role_name, tab, 'SELECT,INSERT,UPDATE,REFERENCES');
    END LOOP;
  END LOOP;
  FOREACH rpc IN ARRAY ARRAY['public.word_games_library_v1()'::regprocedure, 'public.word_games_progress_v1()'::regprocedure,
                             'public.word_games_answer_v1(uuid,text,text,text)'::regprocedure] LOOP
    ASSERT (SELECT prosecdef AND proconfig = ARRAY['search_path=pg_catalog, pg_temp'] FROM pg_proc WHERE oid = rpc);
    ASSERT NOT has_function_privilege('anon', rpc, 'EXECUTE');
    ASSERT NOT has_function_privilege('service_role', rpc, 'EXECUTE');
    ASSERT has_function_privilege('authenticated', rpc, 'EXECUTE');
  END LOOP;

  SELECT jsonb_build_object('sub', u.id, 'session_id', s.id, 'role', 'authenticated') INTO claims
  FROM auth.users u JOIN auth.sessions s ON u.id = s.user_id CROSS JOIN private.api_session_boundary b
  WHERE u.email = 'test@2000nl.test' AND s.created_at >= b.sessions_not_before
    AND (s.not_after IS NULL OR s.not_after > now())
    AND NOT EXISTS (SELECT 1 FROM public.connected_client_sessions cs WHERE cs.auth_session_id = s.id)
  ORDER BY s.created_at DESC LIMIT 1;
  ASSERT claims IS NOT NULL, 'Sign in once with the existing local QA account';
  PERFORM set_config('test.games_claims', claims::text, true);
  PERFORM set_config('test.games_key', 'g1-' || replace(gen_random_uuid()::text, '-', ''), true);
  PERFORM set_config('test.games_attempt', gen_random_uuid()::text, true);
  PERFORM set_config('test.games_question', 'Dev_Q-' || gen_random_uuid()::text, true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  claims jsonb := current_setting('test.games_claims')::jsonb;
  forged jsonb;
  k text := current_setting('test.games_key');
  q text := current_setting('test.games_question');
  attempt uuid := current_setting('test.games_attempt')::uuid;
  before_state jsonb;
  first_state jsonb;
  latest jsonb;
  n bigint;
  bad record;
BEGIN
  -- No identity, missing session, stale session and a session bound to another user.
  FOREACH forged IN ARRAY ARRAY[
    '{}'::jsonb, claims - 'session_id', claims || jsonb_build_object('session_id', gen_random_uuid()),
    claims || jsonb_build_object('sub', gen_random_uuid())
  ] LOOP
    PERFORM set_config('request.jwt.claims', forged::text, true);
    BEGIN
      PERFORM public.word_games_progress_v1();
      RAISE EXCEPTION 'read admitted invalid claims';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM public.word_games_answer_v1(attempt,q,k,'yes');
      RAISE EXCEPTION 'write admitted invalid claims';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  PERFORM set_config('request.jwt.claims', claims::text, true);
  ASSERT jsonb_array_length(public.word_games_library_v1()) > 0;
  before_state := public.word_games_progress_v1();
  n := (before_state->>'turn')::bigint;
  IF n = 0 THEN
    ASSERT before_state = '{"turn":0,"seen":{},"replayed":{},"difficult":{}}'::jsonb;
  END IF;
  FOR bad IN SELECT * FROM (VALUES
    (NULL::uuid, q, k, 'yes'), (attempt, NULL, k, 'yes'), (attempt, '', k, 'yes'),
    (attempt, repeat('x', 129), k, 'yes'), (attempt, 'bad id', k, 'yes'),
    (attempt, 'é', k, 'yes'), (attempt, E'bad\n', k, 'yes'), (attempt, q, NULL, 'yes'),
    (attempt, q, 'g1-' || repeat('f', 31), 'yes'), (attempt, q, k || '0', 'yes'),
    (attempt, q, 'g1-' || repeat('G', 32), 'yes'), (attempt, q, k, NULL),
    (attempt, q, k, 'easy'), (attempt, q, k, 'YES')
  ) AS vals(a, question, skill, result) LOOP
    BEGIN
      PERFORM public.word_games_answer_v1(bad.a,bad.question,bad.skill,bad.result);
      RAISE EXCEPTION 'invalid argument accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  ASSERT public.word_games_progress_v1() = before_state;

  first_state := public.word_games_answer_v1(attempt,q,k,'miss');
  ASSERT (first_state->>'turn')::bigint = n + 1;
  ASSERT first_state->'seen'->q = 'false'::jsonb AND NOT (first_state->'replayed' ? q);
  ASSERT first_state->'difficult'->k->>'id' = q AND first_state->'difficult'->k->>'status' = 'miss';
  ASSERT (first_state->'difficult'->k->>'at')::bigint = n + 1;
  ASSERT public.word_games_answer_v1(attempt,q,k,'miss') = first_state;

  -- Distinct requests sharing an attempt ID conflict instead of overwriting history.
  FOR bad IN SELECT * FROM (VALUES
    (q || '-other', k, 'miss'), (q, 'g1-' || repeat('b', 32), 'miss'), (q, k, 'hint')
  ) AS vals(question, skill, result) LOOP
    BEGIN
      PERFORM public.word_games_answer_v1(attempt,bad.question,bad.skill,bad.result);
      RAISE EXCEPTION 'accepted mismatched attempt';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  END LOOP;
  ASSERT public.word_games_progress_v1() = first_state;

  latest := public.word_games_answer_v1(gen_random_uuid(),q,k,'yes');
  ASSERT latest->'seen' = first_state->'seen';
  ASSERT latest->'difficult' = first_state->'difficult', 'same-day success cleared a difficulty';
  ASSERT (latest->'replayed'->>q)::bigint = n + 2;
  ASSERT public.word_games_answer_v1(attempt,q,k,'miss') = latest, 'old delivery rewound progress';

  latest := public.word_games_answer_v1(gen_random_uuid(),rpad(q,128,'x'),k,'hint');
  ASSERT latest->'difficult'->k->>'status' = 'hint';
  ASSERT latest->'difficult'->k->>'id' = rpad(q,128,'x');
  ASSERT (latest->'difficult'->k->>'at')::bigint = n + 3;
  ASSERT latest->'seen'->rpad(q,128,'x') = 'false'::jsonb;
  ASSERT public.word_games_progress_v1() = latest;

  -- A failed transaction must leave neither a receipt nor a snapshot change.
  BEGIN
    PERFORM public.word_games_answer_v1(gen_random_uuid(),q,k,'yes');
    RAISE EXCEPTION 'test rollback' USING ERRCODE = 'P1001';
  EXCEPTION WHEN SQLSTATE 'P1001' THEN NULL; END;
  ASSERT public.word_games_progress_v1() = latest;
END;
$$;
RESET ROLE;

DO $$
DECLARE
  learner uuid := auth.uid();
  k text := current_setting('test.games_key');
  local_day date;
BEGIN
  SELECT training_day INTO STRICT local_day FROM private.word_games_answers
  WHERE user_id = learner AND attempt_id = current_setting('test.games_attempt')::uuid;
  ASSERT (SELECT count(*) = 3 AND bool_and(training_day =
          (answered_at AT TIME ZONE private.training_user_timezone_v1(learner))::date)
          FROM private.word_games_answers WHERE user_id = learner AND skill_key = k);
  ASSERT (SELECT state->'difficult'->k->>'day' = to_char(local_day, 'YYYY-MM-DD')
          FROM private.word_games_progress WHERE user_id = learner);
  ASSERT private.training_schedule_timezone_v1('Invalid/Timezone') = 'UTC';
  -- Move just this synthetic difficulty back a day, leaving the account settings intact.
  UPDATE private.word_games_progress
  SET state = jsonb_set(state, ARRAY['difficult',k,'day'], to_jsonb(to_char(local_day - 1, 'YYYY-MM-DD')))
  WHERE user_id = learner;
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  k text := current_setting('test.games_key');
  q text := current_setting('test.games_question');
  latest jsonb;
BEGIN
  latest := public.word_games_answer_v1(gen_random_uuid(),q || '-other',k,'yes');
  ASSERT NOT (latest->'difficult' ? k), 'later success failed to clear the shared difficulty';
  ASSERT latest->'seen'->(q || '-other') = 'true'::jsonb AND latest->'seen'->q = 'false'::jsonb;
  ASSERT latest = public.word_games_progress_v1();
END;
$$;
ROLLBACK;
