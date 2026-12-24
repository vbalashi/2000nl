BEGIN;

-- A bulk job remains in the same fenced dictionary translation queue.  The
-- separate membership makes it possible to pause background bulk claims while
-- still allowing a later foreground observation to promote a queued job.
CREATE TABLE private.dictionary_bulk_runs (
  id uuid PRIMARY KEY,
  dictionary_id uuid NOT NULL REFERENCES public.dictionaries(id),
  target_languages text[] NOT NULL CHECK (cardinality(target_languages) BETWEEN 1 AND 10),
  provider text NOT NULL CHECK (provider IN ('openai','deepl','gemini')),
  manifest_sha256 text NOT NULL CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  max_inflight integer NOT NULL CHECK (max_inflight BETWEEN 10 AND 20),
  state text NOT NULL CHECK (state IN ('paused','running','finished')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX dictionary_bulk_one_unfinished
  ON private.dictionary_bulk_runs ((true)) WHERE state <> 'finished';
CREATE TABLE private.dictionary_bulk_jobs (
  run_id uuid NOT NULL REFERENCES private.dictionary_bulk_runs(id),
  job_id uuid PRIMARY KEY REFERENCES public.dictionary_translation_jobs(id) ON DELETE CASCADE,
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  observed_cache_updated_at timestamptz NOT NULL
);
CREATE INDEX dictionary_bulk_jobs_by_run ON private.dictionary_bulk_jobs(run_id,job_id);
ALTER TABLE private.dictionary_bulk_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.dictionary_bulk_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.dictionary_bulk_runs, private.dictionary_bulk_jobs FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.dictionary_bulk_create_v1(p_run uuid, p_dictionary uuid, p_languages text[], p_provider text, p_limit integer, p_manifest_sha256 text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF p_run IS NULL OR p_dictionary IS NULL OR p_languages IS NULL OR cardinality(p_languages) NOT BETWEEN 1 AND 10
     OR EXISTS (SELECT 1 FROM unnest(p_languages) l WHERE l IS NULL OR l !~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$')
     OR p_provider NOT IN ('openai','deepl','gemini') OR p_limit NOT BETWEEN 10 AND 20
     OR p_manifest_sha256 IS NULL OR p_manifest_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid_bulk_run';
  END IF;
  PERFORM pg_advisory_xact_lock(674,1);
  INSERT INTO private.dictionary_bulk_runs (id,dictionary_id,target_languages,provider,max_inflight,manifest_sha256,state)
    VALUES (p_run,p_dictionary,p_languages,p_provider,p_limit,p_manifest_sha256,'paused');
END $$;

CREATE FUNCTION public.dictionary_bulk_set_state_v1(p_run uuid, p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF p_state NOT IN ('paused','running','finished') THEN RAISE EXCEPTION 'invalid_bulk_state'; END IF;
  PERFORM pg_advisory_xact_lock(674,1);
  IF p_state='finished' AND EXISTS (SELECT 1 FROM private.dictionary_bulk_jobs b JOIN public.dictionary_translation_jobs j ON j.id=b.job_id WHERE b.run_id=p_run AND j.status IN ('queued','running')) THEN RETURN false; END IF;
  UPDATE private.dictionary_bulk_runs SET state=p_state,updated_at=clock_timestamp()
    WHERE id=p_run AND state <> 'finished';
  RETURN FOUND;
END $$;

-- Cancel only queued bulk work. Running work must drain before cancellation;
-- a queued job promoted by a learner remains available to the ordinary worker.
CREATE FUNCTION public.dictionary_bulk_cancel_v1(p_run uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(674,1);
  IF NOT EXISTS (SELECT 1 FROM private.dictionary_bulk_runs WHERE id=p_run AND state='paused')
    OR EXISTS (SELECT 1 FROM private.dictionary_bulk_jobs b JOIN public.dictionary_translation_jobs j ON j.id=b.job_id
       WHERE b.run_id=p_run AND j.status='running') THEN RETURN false; END IF;
  UPDATE public.dictionary_translation_jobs j SET status='superseded',lease_token=NULL,lease_expires_at=NULL,
    finished_at=clock_timestamp(),updated_at=clock_timestamp()
    FROM private.dictionary_bulk_jobs b WHERE b.run_id=p_run AND b.job_id=j.id AND j.status='queued' AND j.priority=0;
  UPDATE private.dictionary_bulk_runs SET state='finished',updated_at=clock_timestamp() WHERE id=p_run;
  RETURN true;
END $$;

CREATE FUNCTION public.dictionary_bulk_status_v1(p_run uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT state FROM private.dictionary_bulk_runs WHERE id=p_run
$$;

-- Only aggregate queue health is exposed to the server-side worker.
CREATE FUNCTION public.dictionary_bulk_observe_v1(p_run uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT jsonb_build_object('state',r.state,'foreground_wait_seconds',coalesce((
    SELECT extract(epoch FROM clock_timestamp()-min(j.available_at))
    FROM public.dictionary_translation_jobs j WHERE j.status='queued' AND j.priority>0
      AND j.available_at<=clock_timestamp()),0))
  FROM private.dictionary_bulk_runs r WHERE r.id=p_run
$$;

CREATE FUNCTION public.dictionary_bulk_counts_v1(p_run uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT jsonb_build_object('state',r.state,'dictionary_id',r.dictionary_id,'provider',r.provider,
    'target_languages',r.target_languages,'max_inflight',r.max_inflight,'manifest_sha256',r.manifest_sha256,'queued',count(j.id) FILTER (WHERE j.status='queued'),
    'running',count(j.id) FILTER (WHERE j.status='running'),
    'ready',count(j.id) FILTER (WHERE j.status='ready'),
    'failed',count(j.id) FILTER (WHERE j.status='failed'),
    'superseded',count(j.id) FILTER (WHERE j.status='superseded'))
  FROM private.dictionary_bulk_runs r LEFT JOIN private.dictionary_bulk_jobs b ON b.run_id=r.id
    LEFT JOIN public.dictionary_translation_jobs j ON j.id=b.job_id
  WHERE r.id=p_run GROUP BY r.id,r.state
$$;

-- Atomically bind an unchanged cached slot to an ordinary durable queue job.
-- The source and cache checks run under the same lock order as enqueue/complete.
CREATE FUNCTION public.dictionary_bulk_register_v1(
  p_run uuid,p_entry uuid,p_lang text,p_row_revision text,p_cache_updated_at timestamptz,
  p_fingerprint text,p_content_revision text,p_policy text,p_provider_revision text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE r private.dictionary_bulk_runs%ROWTYPE; w public.word_entries%ROWTYPE;
  c public.word_entry_translations%ROWTYPE; j public.dictionary_translation_jobs%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(674,1);
  SELECT * INTO r FROM private.dictionary_bulk_runs WHERE id=p_run FOR SHARE;
  IF NOT FOUND OR r.state <> 'paused' OR NOT (p_lang=ANY(r.target_languages)) THEN RETURN 'out_of_scope'; END IF;
  SELECT * INTO w FROM public.word_entries WHERE id=p_entry AND archived_at IS NULL FOR SHARE;
  IF NOT FOUND OR w.dictionary_id IS DISTINCT FROM r.dictionary_id THEN RETURN 'out_of_scope'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_entry::text || ':' || p_lang || ':' || r.provider,674));
  IF (public.dictionary_translation_source_v1(p_entry)->>'revision') IS DISTINCT FROM p_row_revision THEN RETURN 'source_changed'; END IF;
  SELECT * INTO c FROM public.word_entry_translations WHERE word_entry_id=p_entry AND target_lang=p_lang AND provider=r.provider FOR UPDATE;
  IF NOT FOUND OR c.status <> 'ready' OR c.updated_at IS DISTINCT FROM p_cache_updated_at
     OR c.source_content_revision IS NOT DISTINCT FROM p_content_revision THEN RETURN 'cache_changed'; END IF;
  -- Never supersede a concurrently requested user job, regardless of priority.
  IF EXISTS (SELECT 1 FROM public.dictionary_translation_jobs WHERE word_entry_id=p_entry AND target_lang=p_lang
    AND provider=r.provider AND status IN ('queued','running')) THEN RETURN 'job_exists'; END IF;
  -- Keep the shared queue small so ordinary background claims do not scan the
  -- entire corpus. Registration and claim are serialized by the same lock.
  IF (SELECT count(*) FROM private.dictionary_bulk_jobs b JOIN public.dictionary_translation_jobs active ON active.id=b.job_id
      WHERE b.run_id=p_run AND active.status IN ('queued','running')) >= 1000 THEN RETURN 'queue_full'; END IF;
  IF EXISTS (SELECT 1 FROM public.dictionary_translation_jobs previous JOIN private.dictionary_bulk_jobs b ON b.job_id=previous.id
      WHERE previous.word_entry_id=p_entry AND previous.target_lang=p_lang AND previous.provider=r.provider
        AND previous.source_fingerprint=p_fingerprint AND previous.source_content_revision=p_content_revision
        AND previous.translation_policy_version=p_policy AND previous.provider_revision=p_provider_revision
        AND previous.source_row_revision=p_row_revision AND b.run_id<>p_run) THEN RETURN 'other_run'; END IF;
  SELECT * INTO j FROM public.enqueue_dictionary_translation_job_v1(p_entry,p_lang,r.provider,p_fingerprint,
    p_content_revision,p_policy,p_provider_revision,0,false,true,p_cache_updated_at);
  IF j.status <> 'queued' OR j.priority <> 0 THEN RETURN 'job_not_queued'; END IF;
  INSERT INTO private.dictionary_bulk_jobs(run_id,job_id,observed_cache_updated_at) VALUES(p_run,j.id,p_cache_updated_at) ON CONFLICT (job_id) DO UPDATE
    SET observed_cache_updated_at=excluded.observed_cache_updated_at
    WHERE private.dictionary_bulk_jobs.run_id=excluded.run_id;
  IF NOT EXISTS (SELECT 1 FROM private.dictionary_bulk_jobs WHERE run_id=p_run AND job_id=j.id) THEN RETURN 'other_run'; END IF;
  RETURN 'registered';
END $$;

-- Narrow helpers preserve the existing invoker boundary of ordinary queue RPCs.
CREATE FUNCTION public.dictionary_bulk_job_is_active_v1(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM private.dictionary_bulk_jobs b JOIN private.dictionary_bulk_runs r ON r.id=b.run_id
    WHERE b.job_id=p_job AND r.state<>'finished')
$$;
CREATE FUNCTION public.dictionary_bulk_cache_unchanged_v1(p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF NOT public.dictionary_bulk_job_is_active_v1(p_job) THEN RETURN true; END IF;
  PERFORM 1 FROM public.word_entry_translations t JOIN public.dictionary_translation_jobs j
    ON t.word_entry_id=j.word_entry_id AND t.target_lang=j.target_lang AND t.provider=j.provider
    JOIN private.dictionary_bulk_jobs b ON b.job_id=j.id
    WHERE j.id=p_job AND t.updated_at=b.observed_cache_updated_at FOR UPDATE OF t;
  RETURN FOUND;
END $$;

-- All claim paths serialize on the same lock, preserving lease reclamation and
-- foreground reservation even when ordinary and bulk workers overlap.
DO $claim_guard$
DECLARE body text; f constant regprocedure := 'public.claim_dictionary_translation_job_v1()'::regprocedure;
BEGIN
  body := pg_get_functiondef(f);
  IF (SELECT prosecdef FROM pg_proc WHERE oid=f) OR
     position('pg_advisory_xact_lock(674, 1)' IN body)=0 OR
     position($q$IF (SELECT count(*) FROM public.dictionary_translation_jobs WHERE status = 'running') >= 2 THEN RETURN; END IF;$q$ IN body)=0 OR
     position('active.status = ''running'' AND active.priority = 0' IN body)=0 OR
     position('dictionary_bulk_jobs' IN body)>0 THEN
    RAISE EXCEPTION 'unexpected_existing_dictionary_claim_contract';
  END IF;
END $claim_guard$;

CREATE OR REPLACE FUNCTION public.claim_dictionary_translation_job_v1() RETURNS SETOF public.dictionary_translation_jobs
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_now timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(674, 1);
  v_now := clock_timestamp();
  UPDATE public.dictionary_translation_jobs SET status=CASE WHEN attempt>=3 THEN 'failed' ELSE 'queued' END,
    available_at=v_now+interval '5 seconds',lease_token=NULL,lease_expires_at=NULL,error_code='provider_timeout',
    updated_at=v_now,finished_at=CASE WHEN attempt>=3 THEN v_now ELSE NULL END
    WHERE status='running' AND lease_expires_at<=v_now;
  IF (SELECT count(*) FROM public.dictionary_translation_jobs j WHERE j.status='running'
      AND (j.priority>0 OR NOT public.dictionary_bulk_job_is_active_v1(j.id))) >= 2 THEN RETURN; END IF;
  RETURN QUERY UPDATE public.dictionary_translation_jobs SET status='running',attempt=attempt+1,
    lease_token=gen_random_uuid(),lease_expires_at=v_now+interval '60 seconds',started_at=v_now,updated_at=v_now
  WHERE id=(SELECT j.id FROM public.dictionary_translation_jobs j WHERE j.status='queued' AND j.available_at<=v_now AND j.attempt < 3
    AND (j.priority>0 OR NOT public.dictionary_bulk_job_is_active_v1(j.id))
    AND (j.priority>0 OR NOT EXISTS (SELECT 1 FROM public.dictionary_translation_jobs active WHERE active.status = 'running' AND active.priority = 0
       AND NOT public.dictionary_bulk_job_is_active_v1(active.id)))
    ORDER BY j.priority DESC,j.available_at,j.created_at,j.id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING *;
END $$;

CREATE FUNCTION public.claim_dictionary_bulk_job_v1(p_run uuid) RETURNS SETOF public.dictionary_translation_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_now timestamptz; r private.dictionary_bulk_runs%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(674,1);
  SELECT * INTO r FROM private.dictionary_bulk_runs WHERE id=p_run FOR SHARE;
  IF NOT FOUND OR r.state <> 'running' THEN RETURN; END IF;
  v_now := clock_timestamp();
  UPDATE public.dictionary_translation_jobs SET status=CASE WHEN attempt>=3 THEN 'failed' ELSE 'queued' END,
    available_at=v_now+interval '5 seconds',lease_token=NULL,lease_expires_at=NULL,error_code='provider_timeout',
    updated_at=v_now,finished_at=CASE WHEN attempt>=3 THEN v_now ELSE NULL END
    WHERE status='running' AND lease_expires_at<=v_now;
  IF (SELECT count(*) FROM public.dictionary_translation_jobs j JOIN private.dictionary_bulk_jobs b ON b.job_id=j.id
      JOIN private.dictionary_bulk_runs active_run ON active_run.id=b.run_id
      WHERE j.status='running' AND active_run.state<>'finished') >= r.max_inflight THEN RETURN; END IF;
  RETURN QUERY UPDATE public.dictionary_translation_jobs SET status='running',attempt=attempt+1,
    lease_token=gen_random_uuid(),lease_expires_at=v_now+interval '60 seconds',started_at=v_now,updated_at=v_now
  WHERE id=(SELECT j.id FROM public.dictionary_translation_jobs j JOIN private.dictionary_bulk_jobs b ON b.job_id=j.id
    WHERE b.run_id=p_run AND j.priority=0 AND j.status='queued' AND j.available_at<=v_now AND j.attempt<3
    ORDER BY j.available_at,j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
  RETURNING *;
END $$;
-- A bulk result must not overwrite a cache that changed while the provider ran.
-- Keep the existing completion logic and insert the check under its job lock.
DO $fence$
DECLARE body text;
  signature constant regprocedure := 'public.complete_dictionary_translation_job_v1(uuid,uuid,jsonb,text)'::regprocedure;
  point constant text := $mark$  IF p_overlay IS NULL OR jsonb_typeof(p_overlay) <> 'object' THEN$mark$;
BEGIN
  body := pg_get_functiondef(signature);
  IF cardinality(string_to_array(body,point)) <> 2 OR
     (SELECT prosecdef FROM pg_proc WHERE oid=signature) OR
     position('v_job.source_row_revision IS DISTINCT FROM v_source_revision' IN body)=0 OR
     position('v_job.lease_token IS DISTINCT FROM p_lease_token' IN body)=0 OR
     position('v_job.lease_expires_at <= clock_timestamp()' IN body)=0 THEN
    RAISE EXCEPTION 'unexpected_completion_fence';
  END IF;
  body := replace(body, point, $guard$  IF NOT public.dictionary_bulk_cache_unchanged_v1(p_job_id) THEN
    UPDATE public.dictionary_translation_jobs SET status='superseded', error_code='source_changed',
      lease_token=NULL,lease_expires_at=NULL,finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=p_job_id;
    RETURN false;
  END IF;
$guard$ || point);
  EXECUTE body;
END $fence$;

REVOKE ALL ON FUNCTION public.dictionary_bulk_create_v1(uuid,uuid,text[],text,integer,text),
  public.dictionary_bulk_set_state_v1(uuid,text), public.dictionary_bulk_register_v1(uuid,uuid,text,text,timestamptz,text,text,text,text),
  public.claim_dictionary_bulk_job_v1(uuid), public.dictionary_bulk_status_v1(uuid), public.dictionary_bulk_observe_v1(uuid), public.dictionary_bulk_counts_v1(uuid), public.dictionary_bulk_cancel_v1(uuid),
  public.dictionary_bulk_job_is_active_v1(uuid), public.dictionary_bulk_cache_unchanged_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dictionary_bulk_create_v1(uuid,uuid,text[],text,integer,text),
  public.dictionary_bulk_set_state_v1(uuid,text), public.dictionary_bulk_register_v1(uuid,uuid,text,text,timestamptz,text,text,text,text),
  public.claim_dictionary_bulk_job_v1(uuid), public.dictionary_bulk_status_v1(uuid), public.dictionary_bulk_observe_v1(uuid), public.dictionary_bulk_counts_v1(uuid), public.dictionary_bulk_cancel_v1(uuid),
  public.dictionary_bulk_job_is_active_v1(uuid), public.dictionary_bulk_cache_unchanged_v1(uuid) TO service_role;
COMMIT;
