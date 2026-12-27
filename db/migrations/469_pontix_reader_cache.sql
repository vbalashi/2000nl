-- Only explicitly tagged, completed Reader translations are short lived.
BEGIN;
CREATE INDEX provider_reader_expiry ON private.provider_work(updated_at, identity)
  WHERE kind='text' AND status='ready' AND result->>'cacheClass'='pontix-reader-v1';

-- Expiry is enforced even when scheduled cleanup is behind. Use the same lock
-- order as admission. The existing claim enforces owner, rate and concurrency.
CREATE FUNCTION public.begin_reader_work_v1(p_kind text,p_identity text,p_account_id uuid,p_input_characters integer,p_limits jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF p_kind IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'invalid_reader_work' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('provider-admission:translation',0));
  DELETE FROM private.provider_work
    WHERE kind='text' AND identity=p_identity AND account_id=p_account_id AND status='ready'
      AND result->>'cacheClass'='pontix-reader-v1' AND updated_at<=statement_timestamp()-interval '720 hours';
  RETURN public.begin_provider_work_v1(p_kind,p_identity,p_account_id,p_input_characters,p_limits);
END $$;
REVOKE ALL ON FUNCTION public.begin_reader_work_v1(text,text,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_reader_work_v1(text,text,uuid,integer,jsonb) TO service_role;

CREATE FUNCTION private.expire_reader_work_v1() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE removed integer;
BEGIN
  WITH batch AS (
    SELECT identity FROM private.provider_work
    WHERE kind='text' AND status='ready' AND result->>'cacheClass'='pontix-reader-v1'
      AND updated_at<=statement_timestamp()-interval '720 hours'
    ORDER BY updated_at,identity LIMIT 1000 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM private.provider_work w USING batch
  WHERE w.kind='text' AND w.identity=batch.identity;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;
REVOKE ALL ON FUNCTION private.expire_reader_work_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Public installations with active pg_cron. A disabled schedule stays disabled.
DO $schedule$
BEGIN
  IF current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    AND EXISTS (SELECT FROM cron.job j WHERE jobname='provider-work-retention' AND coalesce((to_jsonb(j)->>'active')::boolean,true)) THEN
    PERFORM cron.schedule('pontix-reader-retention','*/5 * * * *','SELECT private.expire_reader_work_v1()');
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
