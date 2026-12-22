\set ON_ERROR_STOP on
SELECT :'HOST' = '127.0.0.1' AND current_database() = 'postgres' AS recent_local \gset
\if :recent_local
\else
  DO $$ BEGIN RAISE EXCEPTION 'This script requires the local Library preview database'; END $$;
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

DO $$
DECLARE
  learner uuid := (current_setting('test.games_claims')::jsonb->>'sub')::uuid;
  dictionary uuid;
  older uuid;
  newer uuid;
  results jsonb;
  filters jsonb := '{"sort":"recent","article":null,"parts":[]}';
  cursor_key text;
BEGIN
  PERFORM set_config('request.jwt.claims',current_setting('test.games_claims'),true);
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,owner_user_id,schema_key,schema_version)
    VALUES('nl',gen_random_uuid()::text,'Recent test','user','private',learner,'user-entry-v1',1)
    RETURNING id INTO dictionary;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,management_kind,raw,created_at)
    VALUES(dictionary,'nl','testaaa','noun','user','{}',now()-interval '2 days') RETURNING id INTO older;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,management_kind,raw,created_at)
    VALUES(dictionary,'nl','testzzz','noun','user','{}',now()-interval '1 day') RETURNING id INTO newer;
  results:=public.lookup_platform_v2_library_filtered_entries(learner,'','nl',ARRAY[dictionary],NULL,1,100,filters);
  ASSERT results#>>'{items,0,id}'=newer::text, 'creation order '||left(results::text,350);
  cursor_key:=results#>>'{page,nextGroupCursor}';
  ASSERT cursor_key IS NOT NULL;
  results:=public.lookup_platform_v2_library_filtered_entries(learner,'','nl',ARRAY[dictionary],cursor_key,1,100,filters);
  ASSERT results#>>'{items,0,id}'=older::text, 'wrong second page';
  filters:=filters||jsonb_build_object('dictionaryIds',ARRAY[dictionary],'materialSelection',
    '{"schemaVersion":1,"allowedLanguageCodes":["nl"],"disabledDictionaryIds":[]}'::jsonb);
  results:=private.search_library_headwords_v1(learner,false,'test','nl',ARRAY[dictionary],1,NULL,filters);
  ASSERT results#>>'{items,0,entry,id}'=newer::text, 'recent search order '||left(results::text,320);
  cursor_key:=results#>>'{page,nextCursor}';
  ASSERT cursor_key IS NOT NULL;
  results:=private.search_library_headwords_v1(learner,false,'test','nl',ARRAY[dictionary],1,cursor_key,filters);
  ASSERT results#>>'{items,0,entry,id}'=older::text, 'recent search second page';
  filters:=filters-'materialSelection'-'dictionaryIds';
  UPDATE public.word_entries SET raw='{"notes":"changed"}' WHERE id=older;
  results:=public.lookup_platform_v2_library_filtered_entries(learner,'','nl',ARRAY[dictionary],NULL,1,100,filters);
  ASSERT results#>>'{items,0,id}'=older::text, 'edit should bring word to front';
  ASSERT NOT EXISTS(SELECT FROM private.library_recent_ranks_v1(gen_random_uuid()) WHERE entry_id IN (older,newer));
  ASSERT NOT EXISTS(SELECT FROM private.library_author_edits WHERE entry_id=newer);
END;
$$;
ROLLBACK;
