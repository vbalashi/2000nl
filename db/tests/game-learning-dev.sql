\set ON_ERROR_STOP on
SELECT :'HOST' = '127.0.0.1' AND current_database() = 'postgres' AS games_local \gset
\if :games_local
\else
  DO $$ BEGIN RAISE EXCEPTION 'This script requires the local games preview database'; END $$;
\endif

BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '20s';
DO $$
DECLARE
  claims jsonb;
BEGIN
  SELECT jsonb_build_object('sub', u.id, 'session_id', s.id, 'role', 'authenticated') INTO claims
  FROM auth.users u JOIN auth.sessions s ON u.id = s.user_id CROSS JOIN private.api_session_boundary b
  WHERE u.email = 'test@2000nl.test' AND s.created_at >= b.sessions_not_before
    AND (s.not_after IS NULL OR s.not_after > now())
    AND NOT EXISTS (SELECT 1 FROM public.connected_client_sessions cs WHERE cs.auth_session_id = s.id)
  ORDER BY s.created_at DESC LIMIT 1;
  ASSERT claims IS NOT NULL, 'Sign in once with the existing local QA account';
  PERFORM set_config('test.games_claims', claims::text, true);
END;
$$;

-- Exercise both directions and the known override in a single rolled-back transaction.
DO $$
DECLARE
  learner uuid := (current_setting('test.games_claims')::jsonb->>'sub')::uuid;
  ids uuid[];
  event_id uuid;
BEGIN
  SELECT array_agg(id) INTO ids FROM (
    SELECT e.id FROM private.active_word_entries e
    WHERE e.language_code = 'nl' AND public.can_browse_dictionary(learner, e.dictionary_id)
      AND NOT EXISTS (SELECT FROM public.user_card_status s WHERE s.user_id = learner AND s.entry_id = e.id)
      AND NOT EXISTS (SELECT FROM public.user_card_known_marks k WHERE k.user_id = learner AND k.entry_id = e.id)
    LIMIT 4
  ) candidates;
  ASSERT cardinality(ids) = 4;
  PERFORM set_config('test.games_meanings',ids::text,true);
  INSERT INTO public.user_card_status(user_id,entry_id,card_type_id,in_learning,fsrs_enabled) VALUES
    (learner,ids[1],'word-to-definition',true,false),
    (learner,ids[2],'definition-to-word',false,true),
    (learner,ids[3],'word-to-definition',true,true);
  INSERT INTO public.user_card_action_events(user_id,entry_id,card_type_id,action,action_payload_hash)
    VALUES(learner,ids[3],'definition-to-word','mark_known','test') RETURNING id INTO event_id;
  INSERT INTO public.user_card_known_marks(user_id,entry_id,card_type_id,mark_event_id)
    VALUES(learner,ids[3],'definition-to-word',event_id);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  ids uuid[] := current_setting('test.games_meanings')::uuid[];
  result jsonb;
BEGIN
  BEGIN
    PERFORM public.word_games_learning_v1(ids);
    RAISE EXCEPTION 'anonymous request accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims',current_setting('test.games_claims'),true);
  result := public.word_games_learning_v1(ids);
  ASSERT result->'entryIds' @> to_jsonb(ids), 'expected four visible meanings';
  ASSERT result->'learningIds' @> to_jsonb(ids[1:2]) AND jsonb_array_length(result->'learningIds') = 2;
  ASSERT public.word_games_learning_v1(ids[3:4])->'learningIds' = '[]'::jsonb;
END;
$$;
ROLLBACK;
