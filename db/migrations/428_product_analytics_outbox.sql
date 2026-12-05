BEGIN;

CREATE TABLE private.product_analytics_runtime (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  environment text NOT NULL CHECK (environment IN ('staging', 'production')),
  enabled_from timestamptz NOT NULL,
  enabled_until timestamptz NOT NULL CHECK (enabled_until > enabled_from),
  staging_user_ids uuid[]
);

CREATE TABLE private.product_analytics_first_saved (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE private.product_analytics_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name text NOT NULL CHECK (
    event_name IN ('signup_completed', 'first_word_saved', 'training_started', 'training_completed')
  ),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  training_family text CHECK (training_family IN ('meaning', 'idiom', 'translation')),
  UNIQUE (event_name, source_id),
  CHECK ((training_family IS NOT NULL) = (event_name IN ('training_started', 'training_completed'))),
  next_attempt_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
  lease_id uuid,
  lease_until timestamptz,
  settled_at timestamptz,
  outcome text CHECK (outcome IN ('accepted', 'dropped', 'expired', 'excluded')),
  CHECK ((settled_at IS NULL) = (outcome IS NULL)),
  CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CHECK (settled_at IS NULL OR lease_id IS NULL)
);

CREATE INDEX product_analytics_outbox_pending_idx
  ON private.product_analytics_outbox(next_attempt_at, id) WHERE settled_at IS NULL;
CREATE INDEX product_analytics_outbox_training_retention_idx
  ON private.product_analytics_outbox(settled_at, id) WHERE training_family IS NOT NULL AND settled_at IS NOT NULL;
CREATE INDEX product_analytics_outbox_lease_idx
  ON private.product_analytics_outbox(lease_id) WHERE lease_id IS NOT NULL;
CREATE INDEX product_analytics_outbox_user_idx ON private.product_analytics_outbox(user_id);

ALTER TABLE private.product_analytics_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.product_analytics_first_saved ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.product_analytics_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.product_analytics_runtime, private.product_analytics_first_saved,
  private.product_analytics_outbox FROM PUBLIC, anon, authenticated, service_role,
  authenticator, supabase_auth_admin;

CREATE FUNCTION private.product_analytics_enabled_v1(p_user uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM private.product_analytics_runtime r
    WHERE r.enabled_until > statement_timestamp() AND p_at >= r.enabled_from
      AND (r.staging_user_ids IS NULL OR p_user = ANY(r.staging_user_ids))
  ) THEN private.learner_feature_enabled_v1('product_analytics', p_user) AND EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user AND u.email_confirmed_at IS NOT NULL AND NOT COALESCE(u.is_anonymous, false)
  ) ELSE false END;
$$;

CREATE FUNCTION private.product_analytics_admission_v1(p_user uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN r.status IN ('rejected', 'revoked') THEN 'blocked'
      WHEN private.admission_allowed(u.id) THEN 'allowed'
      ELSE 'pending'
    END
    FROM auth.users u
    LEFT JOIN private.admission_requests r ON r.email = lower(btrim(u.email))
    WHERE u.id = p_user AND u.email_confirmed_at IS NOT NULL
  ), 'blocked');
$$;

CREATE FUNCTION private.enqueue_product_analytics_v1(
  p_event text, p_user uuid, p_source uuid, p_at timestamptz, p_family text DEFAULT NULL
) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  INSERT INTO private.product_analytics_outbox(event_name, user_id, source_id, occurred_at, training_family)
  SELECT p_event, p_user, p_source, p_at, p_family
  WHERE private.product_analytics_enabled_v1(p_user, p_at)
    AND (
      private.product_analytics_admission_v1(p_user) = 'allowed'
      OR (p_event = 'signup_completed' AND private.product_analytics_admission_v1(p_user) = 'pending')
    )
  ON CONFLICT (event_name, source_id) DO NOTHING;
$$;

CREATE FUNCTION private.capture_product_signup_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.email_confirmed_at IS NOT NULL THEN RETURN NULL; END IF;
  END IF;
  IF NEW.email_confirmed_at IS NOT NULL
    AND NEW.email_confirmed_at >= statement_timestamp() - interval '5 minutes'
  THEN
    PERFORM private.enqueue_product_analytics_v1(
      'signup_completed', NEW.id, NEW.id, NEW.email_confirmed_at
    );
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'Product analytics signup capture failed';
  RETURN NULL;
END;
$$;

CREATE FUNCTION private.capture_first_saved_meaning_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  learner_id uuid := auth.uid();
BEGIN
  IF learner_id IS NULL OR NEW.archived_at IS NOT NULL
    OR private.is_pointer_only_dictionary_entry_v1(NEW.raw)
    OR NOT EXISTS (
      SELECT 1 FROM public.dictionaries d
      WHERE d.id = NEW.dictionary_id AND d.kind = 'user' AND d.owner_user_id = learner_id
    )
  THEN
    RETURN NULL;
  END IF;

  -- Record the domain milestone even while analytics is disabled. A later
  -- save must not be reported as a first save after the audience changes.
  INSERT INTO private.product_analytics_first_saved(user_id) VALUES (learner_id)
  ON CONFLICT (user_id) DO NOTHING;
  IF FOUND THEN
    BEGIN
      PERFORM private.enqueue_product_analytics_v1(
        'first_word_saved', learner_id, learner_id, statement_timestamp()
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG 'Product analytics first save capture failed';
    END;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'Product analytics first save milestone failed';
  RETURN NULL;
END;
$$;

CREATE FUNCTION private.capture_product_training_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  became_ready boolean := NEW.planned_total > 0 AND NEW.completed_at IS NULL;
  became_complete boolean := NEW.completed_at IS NOT NULL
    AND NEW.completion_reason IN ('completed', 'exhausted');
BEGIN
  IF NEW.expires_at <= statement_timestamp() OR NEW.superseded_at IS NOT NULL
    OR NOT private.product_analytics_enabled_v1(NEW.user_id, NEW.created_at)
  THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    became_ready := became_ready AND OLD.planned_total = 0 AND OLD.completed_at IS NULL;
    became_complete := became_complete AND OLD.completed_at IS NULL;
  END IF;
  IF became_ready THEN
    PERFORM private.enqueue_product_analytics_v1(
      'training_started', NEW.user_id, NEW.id, statement_timestamp(), NEW.exercise_family
    );
  ELSIF became_complete AND (
    NEW.completion_reason = 'completed'
    OR CASE WHEN NEW.exercise_family = 'meaning' THEN EXISTS (
      SELECT 1 FROM public.training_session_members m
      WHERE m.session_id = NEW.id AND m.consumed_at IS NOT NULL
    ) ELSE EXISTS (
      SELECT 1 FROM public.training_session_exercise_members m
      WHERE m.session_id = NEW.id AND m.consumed_at IS NOT NULL
    ) END
  ) THEN
    PERFORM private.enqueue_product_analytics_v1(
      'training_completed', NEW.user_id, NEW.id, NEW.completed_at, NEW.exercise_family
    );
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'Product analytics training capture failed';
  RETURN NULL;
END;
$$;

CREATE FUNCTION private.exclude_blocked_product_analytics_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE private.product_analytics_outbox q
  SET outcome = 'excluded', settled_at = statement_timestamp(), lease_id = NULL, lease_until = NULL
  WHERE q.settled_at IS NULL AND (
    q.user_id = NEW.user_id OR (NEW.user_id IS NULL AND EXISTS (
      SELECT 1 FROM auth.users u WHERE u.id = q.user_id AND lower(btrim(u.email)) = NEW.email
    ))
  );
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'Product analytics admission exclusion failed';
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.product_analytics_enabled_v1(uuid, timestamptz),
  private.product_analytics_admission_v1(uuid),
  private.enqueue_product_analytics_v1(text, uuid, uuid, timestamptz, text),
  private.capture_product_signup_v1(), private.capture_first_saved_meaning_v1(),
  private.capture_product_training_v1(), private.exclude_blocked_product_analytics_v1()
  FROM PUBLIC, anon, authenticated, service_role,
  authenticator, supabase_auth_admin;

-- The name sorts after the group assignment trigger on the same Auth row.
CREATE TRIGGER trg_product_analytics_signup
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.capture_product_signup_v1();

CREATE TRIGGER trg_product_analytics_first_saved
  AFTER INSERT ON public.word_entries FOR EACH ROW
  WHEN (NEW.management_kind = 'user')
  EXECUTE FUNCTION private.capture_first_saved_meaning_v1();

-- Installing the trigger holds the write lock until commit. Existing saves
-- seed only the domain milestone. No historical event is queued.
INSERT INTO private.product_analytics_first_saved(user_id)
SELECT DISTINCT d.owner_user_id
FROM public.dictionaries d
WHERE d.kind = 'user' AND d.owner_user_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.word_entries e
    WHERE e.dictionary_id = d.id AND e.management_kind = 'user'
      AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
  )
ON CONFLICT (user_id) DO NOTHING;

CREATE TRIGGER trg_product_analytics_training
  AFTER INSERT OR UPDATE OF planned_total, completed_at, completion_reason ON public.training_sessions
  FOR EACH ROW EXECUTE FUNCTION private.capture_product_training_v1();

CREATE TRIGGER trg_product_analytics_admission_exclusion
  AFTER INSERT OR UPDATE OF status ON private.admission_requests FOR EACH ROW
  WHEN (NEW.status IN ('rejected', 'revoked'))
  EXECUTE FUNCTION private.exclude_blocked_product_analytics_v1();

CREATE FUNCTION public.claim_product_analytics_events_v1(
  p_environment text, p_staging_user_ids uuid[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  current_time_value timestamptz := statement_timestamp();
  batch_id uuid := gen_random_uuid();
  claimed_count integer;
BEGIN
  IF NOT COALESCE(
    (p_environment = 'production' AND p_staging_user_ids IS NULL)
    OR (p_environment = 'staging' AND cardinality(p_staging_user_ids) BETWEEN 1 AND 100
      AND array_position(p_staging_user_ids, NULL) IS NULL), false
  ) THEN
    RAISE EXCEPTION 'invalid analytics runtime configuration' USING ERRCODE = '22023';
  END IF;

  -- A valid, running dispatcher is required before action triggers can capture.
  INSERT INTO private.product_analytics_runtime(environment, enabled_from, enabled_until, staging_user_ids)
  VALUES (p_environment, current_time_value, current_time_value + interval '2 minutes', p_staging_user_ids)
  ON CONFLICT (singleton) DO UPDATE
    SET enabled_until = GREATEST(product_analytics_runtime.enabled_until, EXCLUDED.enabled_until),
        staging_user_ids = EXCLUDED.staging_user_ids
    WHERE product_analytics_runtime.environment = EXCLUDED.environment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'analytics runtime environment mismatch' USING ERRCODE = '22023';
  END IF;

  WITH candidates AS MATERIALIZED (
    SELECT q.id,
      CASE
        WHEN q.attempts >= 6 OR q.occurred_at < current_time_value -
          CASE WHEN q.event_name = 'signup_completed' THEN interval '7 days' ELSE interval '1 day' END
          THEN 'expired'
        WHEN NOT private.product_analytics_enabled_v1(q.user_id, q.occurred_at) THEN 'excluded'
        WHEN q.event_name = 'signup_completed'
          AND private.product_analytics_admission_v1(q.user_id) = 'pending' THEN 'deferred'
        WHEN private.product_analytics_admission_v1(q.user_id) <> 'allowed' THEN 'excluded'
      END AS disposition
    FROM private.product_analytics_outbox q
    WHERE q.settled_at IS NULL AND q.next_attempt_at <= current_time_value
      AND (q.lease_until IS NULL OR q.lease_until <= current_time_value)
    ORDER BY q.next_attempt_at, q.id
    LIMIT 20 FOR UPDATE OF q SKIP LOCKED
  ), updated AS (
    UPDATE private.product_analytics_outbox q
    SET lease_id = CASE WHEN c.disposition IS NULL THEN batch_id END,
        lease_until = CASE WHEN c.disposition IS NULL THEN current_time_value + interval '1 minute' END,
        settled_at = CASE WHEN c.disposition <> 'deferred' THEN current_time_value END,
        outcome = NULLIF(c.disposition, 'deferred'),
        next_attempt_at = CASE WHEN c.disposition = 'deferred'
          THEN current_time_value + interval '1 minute' ELSE q.next_attempt_at END,
        attempts = q.attempts + CASE WHEN c.disposition IS NULL THEN 1 ELSE 0 END
    FROM candidates c WHERE q.id = c.id
    RETURNING q.lease_id
  )
  SELECT count(*) FILTER (WHERE lease_id IS NOT NULL)::integer INTO claimed_count FROM updated;

  -- A training run's write window is 24 hours. Terminal queue records can
  -- expire after 30 days while the lifetime signup / save milestones remain.
  DELETE FROM private.product_analytics_outbox q
  WHERE q.id IN (
    SELECT old.id FROM private.product_analytics_outbox old
    WHERE old.training_family IS NOT NULL AND old.settled_at < current_time_value - interval '30 days'
    ORDER BY old.settled_at, old.id LIMIT 50 FOR UPDATE SKIP LOCKED
  );

  RETURN CASE WHEN claimed_count > 0 THEN batch_id END;
END;
$$;

CREATE FUNCTION public.prepare_product_analytics_delivery_v1(p_claim uuid)
RETURNS TABLE (
  id uuid, event_name text, user_id uuid, occurred_at timestamptz, training_family text, attempts integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE private.product_analytics_outbox q
  SET outcome = 'excluded', settled_at = statement_timestamp(), lease_id = NULL, lease_until = NULL
  WHERE q.lease_id = p_claim AND q.lease_until > statement_timestamp()
    AND (NOT private.product_analytics_enabled_v1(q.user_id, q.occurred_at)
      OR private.product_analytics_admission_v1(q.user_id) = 'blocked'
      OR (q.event_name <> 'signup_completed' AND private.product_analytics_admission_v1(q.user_id) = 'pending'));

  UPDATE private.product_analytics_outbox q
  SET next_attempt_at = statement_timestamp() + interval '1 minute',
      attempts = q.attempts - 1, lease_id = NULL, lease_until = NULL
  WHERE q.lease_id = p_claim AND q.lease_until > statement_timestamp()
    AND q.event_name = 'signup_completed' AND private.product_analytics_admission_v1(q.user_id) = 'pending';

  RETURN QUERY
  SELECT q.id, q.event_name, q.user_id, q.occurred_at, q.training_family, q.attempts
  FROM private.product_analytics_outbox q
  WHERE q.lease_id = p_claim AND q.lease_until > statement_timestamp()
    AND private.product_analytics_enabled_v1(q.user_id, q.occurred_at)
    AND private.product_analytics_admission_v1(q.user_id) = 'allowed'
  ORDER BY q.occurred_at, q.id;
END;
$$;

CREATE FUNCTION public.settle_product_analytics_events_v1(
  p_claim uuid, p_accepted uuid[], p_dropped uuid[], p_retry_after_seconds integer
) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE private.product_analytics_outbox q
  SET outcome = CASE WHEN q.id = ANY(p_accepted) THEN 'accepted'
                     WHEN q.id = ANY(p_dropped) THEN 'dropped'
                     WHEN q.attempts >= 6 THEN 'expired' END,
      settled_at = CASE
        WHEN q.id = ANY(p_accepted) OR q.id = ANY(p_dropped) OR q.attempts >= 6
        THEN statement_timestamp() END,
      next_attempt_at = statement_timestamp() + make_interval(
        secs => GREATEST(30 << q.attempts, LEAST(p_retry_after_seconds, 86400)) + random() * 5
      ),
      lease_id = NULL, lease_until = NULL
  WHERE q.lease_id = p_claim AND q.lease_until > statement_timestamp();
$$;

REVOKE ALL ON FUNCTION public.claim_product_analytics_events_v1(text, uuid[]),
  public.prepare_product_analytics_delivery_v1(uuid), public.settle_product_analytics_events_v1(uuid, uuid[], uuid[], integer)
  FROM PUBLIC, anon, authenticated, authenticator, supabase_auth_admin;

GRANT EXECUTE ON FUNCTION public.claim_product_analytics_events_v1(text, uuid[]),
  public.prepare_product_analytics_delivery_v1(uuid), public.settle_product_analytics_events_v1(uuid, uuid[], uuid[], integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
