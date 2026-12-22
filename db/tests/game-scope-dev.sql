-- Read-only RPC assertions against an isolated, seeded NL development preview.
-- The synthetic frequency profile and its ranks exist only inside this transaction.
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

-- Use a single readable, distinct article and meaning per rank. Select
-- non-adjacent first and last candidates so a page-only implementation fails.
CREATE TEMP TABLE game_fixture ON COMMIT DROP AS
WITH candidates AS (
  SELECT private.vocabulary_spelling_key_v1(e.headword) spelling, e.id, g.id gid
  FROM private.active_word_entries e
  JOIN private.source_entry_bindings b ON b.word_entry_id = e.id AND b.binding_state = 'active'
  JOIN private.article_members_v1 g ON g.management_kind = 'source' AND g.dictionary_id = b.dictionary_id
    AND g.identity_scheme_version = b.identity_scheme_version AND g.source_group_key = b.source_group_key
  WHERE e.language_code = 'nl'
), singles AS (
  SELECT *, count(*) OVER (PARTITION BY spelling) AS spellings, count(*) OVER (PARTITION BY gid) AS siblings
  FROM candidates
)
SELECT spelling, id, gid, row_number() OVER (ORDER BY spelling)::int AS rank FROM singles
WHERE spellings = 1 AND siblings = 1 AND length(spelling) BETWEEN 1 AND 512
ORDER BY spelling LIMIT 2501;
GRANT SELECT ON game_fixture TO authenticated;
INSERT INTO private.vocabulary_frequency_profiles(language_code, profile, revision, max_rank)
  VALUES ('nl','spoken','game-scope-test',2501);
INSERT INTO private.vocabulary_frequency_ranks(language_code, profile, spelling_key, rank)
  SELECT 'nl','spoken', spelling, rank FROM game_fixture;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  filters jsonb := '{"parts":[],"article":null,"vocabulary":{"mode":"frequency","materialKinds":[],"profile":"spoken","from":1,"to":1,"meanings":"all"}}';
  ids uuid[];
  chosen uuid;
  size int;
  result jsonb;
BEGIN
  BEGIN
    PERFORM public.word_games_scope_v1('{}','{}',true,'',NULL,'{}',NULL);
    RAISE EXCEPTION 'missing session was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', current_setting('test.games_claims'), true);
  ASSERT (SELECT count(*) FROM game_fixture) = 2501, 'seed a sufficiently large dictionary';
  SELECT array_agg(id ORDER BY rank) INTO ids FROM game_fixture;
  FOREACH size IN ARRAY ARRAY[5,20,2500,2501] LOOP
    filters := jsonb_set(filters,'{vocabulary,to}',to_jsonb(size));
    result := public.word_games_scope_v1(ids,'{}',true,'',NULL,filters,NULL);
    ASSERT (result->>'total')::int = size AND (result->>'meaningCount')::int = size;
    ASSERT jsonb_array_length(result->'entryIds') = size AND result->'entryIds' ? ids[size]::text;
    ASSERT size = 2501 OR NOT (result->'entryIds' ? ids[size+1]::text);
  END LOOP;
  SELECT gid INTO chosen FROM game_fixture WHERE rank = 2501;
  result := public.word_games_scope_v1(ids,ARRAY[chosen],false,'',NULL,filters,NULL);
  ASSERT result->'entryIds' = jsonb_build_array(ids[2501]);
  result := public.word_games_scope_v1(ids,ARRAY[chosen],true,'',NULL,filters,NULL);
  ASSERT (result->>'articleCount')::int = 2500 AND NOT (result->'entryIds' ? ids[2501]::text);
  result := public.word_games_scope_v1(ids,'{}',true,'','{}',filters,NULL);
  ASSERT result->'entryIds' = '[]'::jsonb AND result->>'total' = '0';
  BEGIN
    PERFORM public.word_games_scope_v1(ids,ARRAY[chosen],false,'',NULL,
      jsonb_set(filters,'{vocabulary,to}','2500'),NULL);
    RAISE EXCEPTION 'stale selection was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
END;
$$;
ROLLBACK;
