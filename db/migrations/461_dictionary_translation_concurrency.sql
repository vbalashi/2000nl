-- Global cap across worker processes. Configure with ALTER FUNCTION ... SET.
CREATE OR REPLACE FUNCTION public.claim_dictionary_translation_job_v1() RETURNS SETOF public.dictionary_translation_jobs
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz;
  v_running integer;
  v_setting text := current_setting('dilum.dictionary_translation_concurrency', true);
  v_limit integer := 2;
BEGIN
  -- Fixed global provider concurrency, even if a deploy briefly overlaps workers.
  PERFORM pg_advisory_xact_lock(674, 1);
  v_now := clock_timestamp();
  IF v_setting ~ '^([2-9]|1[0-9]|20)$' THEN
    v_limit := v_setting::integer;
  END IF;
  UPDATE public.dictionary_translation_jobs SET
    status = CASE WHEN attempt >= 3 THEN 'failed' ELSE 'queued' END,
    available_at = v_now + interval '5 seconds', lease_token = NULL, lease_expires_at = NULL,
    error_code = 'provider_timeout', updated_at = v_now,
    finished_at = CASE WHEN attempt >= 3 THEN v_now ELSE NULL END
  WHERE status = 'running' AND lease_expires_at <= v_now;
  SELECT count(*) INTO v_running FROM public.dictionary_translation_jobs WHERE status = 'running';
  IF v_running >= 2 AND v_running >= v_limit THEN
    RETURN;
  END IF;
  RETURN QUERY UPDATE public.dictionary_translation_jobs SET status = 'running',
    attempt = attempt + 1, lease_token = gen_random_uuid(),
    lease_expires_at = v_now + interval '60 seconds', started_at = v_now, updated_at = v_now
  WHERE id = (SELECT id FROM public.dictionary_translation_jobs
    WHERE status = 'queued' AND available_at <= v_now AND attempt < 3
      -- Speculation must leave capacity for a later visible-card request.
      AND (priority > 0 OR NOT EXISTS (
        SELECT 1 FROM public.dictionary_translation_jobs active
        WHERE active.status = 'running' AND active.priority = 0))
    ORDER BY priority DESC, available_at, created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING *;
END $$;
