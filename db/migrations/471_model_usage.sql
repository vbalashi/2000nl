-- Private operational usage. One row per request and zero or more provider attempts.
BEGIN;
CREATE TABLE private.model_requests (
  request_id uuid PRIMARY KEY,
  account_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  client text NOT NULL CHECK (client IN ('2000nl','pontix_chrome','pontix_chrome_reader_test',
    'audiofilms_server','audiofilms_web','audiofilms_chrome','other','dictionary_worker')),
  operation text NOT NULL CHECK (operation IN ('translate','lookup','dictionary','draft','article',
    'assistant','reader_discussion','clarify_selection','caption_discussion','dictionary_job')),
  http_status integer NOT NULL CHECK (http_status BETWEEN 100 AND 599),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  cached boolean,
  pending boolean NOT NULL,
  CHECK ((account_id IS NULL) = (client='dictionary_worker')),
  CHECK ((operation='dictionary_job') = (client='dictionary_worker'))
);
CREATE INDEX model_requests_time ON private.model_requests(started_at);
CREATE INDEX model_requests_account ON private.model_requests(account_id,started_at);
CREATE TABLE private.model_attempts (
  request_id uuid NOT NULL REFERENCES private.model_requests ON DELETE CASCADE,
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 64),
  provider text NOT NULL CHECK (provider IN ('openai','azure_openai','gemini','deepl')),
  model text CHECK (model ~ '^[A-Za-z0-9._-]{1,100}$'),
  status integer CHECK (status BETWEEN 100 AND 599),
  input_tokens integer CHECK (input_tokens>=0),
  output_tokens integer CHECK (output_tokens>=0),
  cached_input_tokens integer CHECK (cached_input_tokens BETWEEN 0 AND input_tokens),
  reasoning_tokens integer CHECK (reasoning_tokens>=0),
  input_characters integer CHECK (input_characters>=0),
  PRIMARY KEY (request_id,attempt)
);
ALTER TABLE private.model_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.model_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.model_requests,private.model_attempts FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

CREATE FUNCTION public.record_model_usage_v1(
  p_request uuid,p_account uuid,p_started timestamptz,p_client text,p_operation text,
  p_status integer,p_duration integer,p_cached boolean,p_pending boolean,p_attempts jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_started IS NULL OR NOT isfinite(p_started)
     OR p_started NOT BETWEEN now()-interval '1 hour' AND now()+interval '1 minute'
     OR jsonb_typeof(p_attempts) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_attempts)>64 OR octet_length(p_attempts::text)>32768 THEN
    RAISE EXCEPTION 'invalid_model_usage';
  END IF;
  INSERT INTO private.model_requests(request_id,account_id,started_at,client,operation,http_status,duration_ms,cached,pending)
  VALUES (p_request,p_account,p_started,p_client,p_operation,p_status,p_duration,p_cached,p_pending)
  ON CONFLICT (request_id) DO NOTHING;
  -- A replay cannot duplicate attempts or replace the original attribution.
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO private.model_attempts(request_id,attempt,provider,model,status,input_tokens,
    output_tokens,cached_input_tokens,reasoning_tokens,input_characters)
  SELECT p_request,n,a->>'provider',a->>'model',(a->>'status')::integer,
    (a->>'inputTokens')::integer,(a->>'outputTokens')::integer,
    (a->>'cachedInputTokens')::integer,(a->>'reasoningTokens')::integer,(a->>'inputCharacters')::integer
  FROM jsonb_array_elements(p_attempts) WITH ORDINALITY AS attempts(a,n);
  -- Supplement idle housekeeping with a small, indexed batch during bursts.
  DELETE FROM private.model_requests WHERE request_id IN (
    SELECT r.request_id FROM private.model_requests r
    WHERE r.started_at < now() - interval '720 hours'
    ORDER BY r.started_at LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_model_usage_v1(uuid,uuid,timestamptz,text,text,integer,integer,boolean,boolean,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.record_model_usage_v1(uuid,uuid,timestamptz,text,text,integer,integer,boolean,boolean,jsonb)
 TO service_role;

-- Separate grains prevent requests from being double counted across models and retries.
CREATE VIEW private.model_request_hours AS
 WITH per_request AS (
   SELECT r.request_id, date_trunc('hour', r.started_at AT TIME ZONE 'UTC') AS hour_utc,
     r.account_id, r.client, r.operation, r.cached, r.pending, r.http_status,
     count(a.attempt) AS attempts,
     count(a.attempt) FILTER (WHERE a.provider<>'deepl' AND
       (a.input_tokens IS NULL OR a.output_tokens IS NULL)) AS missing_token_usage,
     sum(a.input_tokens) AS input_tokens, sum(a.output_tokens) AS output_tokens,
     sum(a.input_characters) FILTER (WHERE a.provider='deepl') AS translation_characters
   FROM private.model_requests r LEFT JOIN private.model_attempts a USING (request_id)
   GROUP BY r.request_id
 )
 SELECT hour_utc,account_id,client,operation,
   CASE WHEN client='pontix_chrome' THEN 'pontix'
        WHEN client='pontix_chrome_reader_test' THEN 'pontix_test'
        WHEN client IN ('audiofilms_server','audiofilms_web','audiofilms_chrome') THEN 'audiofilms'
        ELSE client END AS service,
   count(*) AS requests,count(*) FILTER (WHERE cached) AS cache_hits,
   count(*) FILTER (WHERE pending) AS pending,count(*) FILTER (WHERE http_status>=400) AS failures,
   sum(attempts) AS attempts, sum(missing_token_usage) AS missing_token_usage,
   sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
   sum(translation_characters) AS translation_characters
 FROM per_request GROUP BY 1,2,3,4;
CREATE VIEW private.model_attempt_hours AS
 SELECT date_trunc('hour',r.started_at AT TIME ZONE 'UTC') AS hour_utc,r.account_id,r.client,r.operation,
 a.provider,a.model,count(*) AS attempts,
 count(*) FILTER (WHERE a.status IS NULL OR a.status>=400) AS http_or_transport_failures,
 count(*) FILTER (WHERE a.provider<>'deepl' AND (a.input_tokens IS NULL OR a.output_tokens IS NULL)) AS missing_token_usage,
 sum(a.input_tokens) AS input_tokens,sum(a.cached_input_tokens) AS cached_input_tokens,
 sum(a.output_tokens) AS output_tokens,sum(a.reasoning_tokens) AS reasoning_tokens,
 sum(a.input_characters) AS input_characters
 FROM private.model_requests r JOIN private.model_attempts a USING (request_id)
 GROUP BY 1,2,3,4,5,6;
REVOKE ALL ON private.model_request_hours,private.model_attempt_hours FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
CREATE FUNCTION private.expire_model_usage_v1() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE removed integer;
BEGIN
  WITH batch AS (
    SELECT request_id FROM private.model_requests
    WHERE started_at < statement_timestamp() - interval '720 hours'
    ORDER BY started_at LIMIT 1000 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM private.model_requests r USING batch WHERE r.request_id=batch.request_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;
REVOKE ALL ON FUNCTION private.expire_model_usage_v1()
 FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

-- Public installations with active pg_cron. A disabled schedule stays disabled.
DO $schedule$
BEGIN
  IF current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    AND EXISTS (SELECT FROM cron.job j WHERE jobname='provider-work-retention' AND coalesce((to_jsonb(j)->>'active')::boolean,true)) THEN
    PERFORM cron.schedule('model-usage-retention','*/5 * * * *','SELECT private.expire_model_usage_v1()');
  END IF;
END $schedule$;

-- Retain the existing guarded housekeeping entry point and return shape.
CREATE OR REPLACE FUNCTION provider_housekeeping.run_provider_housekeeping_v1(expected_system_identifier text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, private, pg_temp
SET statement_timeout = '15s'
SET lock_timeout = '250ms' AS $$
DECLARE
  cutoff timestamptz := clock_timestamp();
  windows_deleted integer; pending_deleted integer; failed_deleted integer;
  windows_oldest timestamptz; pending_oldest timestamptz; failed_oldest timestamptz;
  windows_backlog integer; pending_backlog integer; failed_backlog integer;
BEGIN
  IF expected_system_identifier IS NULL OR expected_system_identifier !~ '^[0-9]{1,20}$' OR
    (SELECT system_identifier::text FROM pg_control_system()) <> expected_system_identifier THEN
    RAISE EXCEPTION 'provider_housekeeping_wrong_database' USING ERRCODE = '42501';
  END IF;
  -- A second invocation never waits on or overlaps the first.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('2000nl:provider-housekeeping:v1', 0)) THEN
    RAISE EXCEPTION 'provider_housekeeping_overlap' USING ERRCODE = '55P03';
  END IF;
  PERFORM private.expire_reader_work_v1();
  PERFORM private.expire_model_usage_v1();
  WITH selected AS (
    SELECT family, subject FROM private.provider_admission_windows
    WHERE window_started_at < cutoff - interval '1 day'
    ORDER BY window_started_at, family, subject LIMIT 1000 FOR UPDATE SKIP LOCKED
  ) DELETE FROM private.provider_admission_windows a USING selected s
    WHERE a.family = s.family AND a.subject = s.subject;
  GET DIAGNOSTICS windows_deleted = ROW_COUNT;
  WITH selected AS (
    SELECT kind, identity FROM private.provider_work
    WHERE status = 'pending' AND lease_expires_at < cutoff - interval '1 day'
    ORDER BY lease_expires_at, kind, identity LIMIT 1000 FOR UPDATE SKIP LOCKED
  ) DELETE FROM private.provider_work w USING selected s
    WHERE w.kind = s.kind AND w.identity = s.identity;
  GET DIAGNOSTICS pending_deleted = ROW_COUNT;
  WITH selected AS (
    SELECT kind, identity FROM private.provider_work
    WHERE status = 'failed' AND updated_at < cutoff - interval '7 days'
    ORDER BY updated_at, kind, identity LIMIT 1000 FOR UPDATE SKIP LOCKED
  ) DELETE FROM private.provider_work w USING selected s
    WHERE w.kind = s.kind AND w.identity = s.identity;
  GET DIAGNOSTICS failed_deleted = ROW_COUNT;
  SELECT min(window_started_at) INTO windows_oldest FROM private.provider_admission_windows
    WHERE window_started_at < cutoff - interval '1 day';
  SELECT min(lease_expires_at) INTO pending_oldest FROM private.provider_work
    WHERE status = 'pending' AND lease_expires_at < cutoff - interval '1 day';
  SELECT min(updated_at) INTO failed_oldest FROM private.provider_work
    WHERE status = 'failed' AND updated_at < cutoff - interval '7 days';
  -- Count at most 1001 per category; 1001 means at least 1001.
  SELECT count(*) INTO windows_backlog FROM (SELECT 1 FROM private.provider_admission_windows WHERE window_started_at < cutoff - interval '1 day' LIMIT 1001) q;
  SELECT count(*) INTO pending_backlog FROM (SELECT 1 FROM private.provider_work WHERE status = 'pending' AND lease_expires_at < cutoff - interval '1 day' LIMIT 1001) q;
  SELECT count(*) INTO failed_backlog FROM (SELECT 1 FROM private.provider_work WHERE status = 'failed' AND updated_at < cutoff - interval '7 days' LIMIT 1001) q;
  RETURN jsonb_build_object('cutoff', cutoff,
    'deleted', jsonb_build_object('windows', windows_deleted, 'pending', pending_deleted, 'failed', failed_deleted),
    'backlogCappedAt1001', jsonb_build_object('windows', windows_backlog, 'pending', pending_backlog, 'failed', failed_backlog),
    'oldestEligible', jsonb_build_object('windows', windows_oldest, 'pending', pending_oldest, 'failed', failed_oldest));
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
