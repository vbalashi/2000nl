-- Live billing schema; checkout and webhooks remain disabled by default.
BEGIN;


CREATE TABLE private.paddle_live_attempts (
  transaction_id text PRIMARY KEY CHECK (transaction_id ~ '^txn_[a-z0-9]{26}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  price_id text NOT NULL CHECK (price_id ~ '^pri_[a-z0-9]{26}$'),
  plan text NOT NULL CHECK (plan IN ('month', 'year')),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX paddle_live_attempts_user ON private.paddle_live_attempts(user_id);

-- Store only normalized, content-free facts. Their projection is independent of delivery order.
CREATE TABLE private.paddle_live_events (
  event_id text PRIMARY KEY CHECK (event_id ~ '^evt_[a-z0-9]{26}$'),
  kind text NOT NULL CHECK (kind IN ('payment', 'created', 'subscription', 'refund')),
  occurred_at timestamptz NOT NULL,
  transaction_id text CHECK (transaction_id ~ '^txn_[a-z0-9]{26}$'),
  subscription_id text CHECK (subscription_id ~ '^sub_[a-z0-9]{26}$'),
  price_id text CHECK (price_id ~ '^pri_[a-z0-9]{26}$'),
  valid_from timestamptz,
  valid_until timestamptz,
  cancel_at timestamptz,
  terminal boolean NOT NULL DEFAULT false,
  renewal boolean NOT NULL DEFAULT false,
  adjustment_id text CHECK (adjustment_id ~ '^adj_[a-z0-9]{26}$'),
  amount bigint CHECK (amount > 0),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  CHECK ((valid_from IS NULL AND valid_until IS NULL) OR
    (valid_from IS NOT NULL AND valid_until IS NOT NULL AND valid_from < valid_until)),
  CHECK (
    (kind = 'payment' AND transaction_id IS NOT NULL AND subscription_id IS NOT NULL AND price_id IS NOT NULL
      AND amount IS NOT NULL AND currency IS NOT NULL) OR
    (kind = 'created' AND transaction_id IS NOT NULL AND subscription_id IS NOT NULL AND price_id IS NOT NULL AND valid_until IS NOT NULL) OR
    (kind = 'subscription' AND subscription_id IS NOT NULL AND (NOT terminal OR cancel_at IS NOT NULL)) OR
    (kind = 'refund' AND transaction_id IS NOT NULL AND adjustment_id IS NOT NULL AND amount IS NOT NULL AND currency IS NOT NULL)
  )
);
CREATE INDEX paddle_live_events_txn ON private.paddle_live_events(transaction_id, kind);
CREATE INDEX paddle_live_events_subscription ON private.paddle_live_events(subscription_id, kind, occurred_at DESC);
ALTER TABLE private.paddle_live_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.paddle_live_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.paddle_live_attempts, private.paddle_live_events FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.register_paddle_live_attempt(p_transaction text, p_user uuid, p_price text, p_plan text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO private.paddle_live_attempts(transaction_id, user_id, price_id, plan)
  VALUES (p_transaction, p_user, p_price, p_plan);
$$;
REVOKE ALL ON FUNCTION public.register_paddle_live_attempt(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_paddle_live_attempt(text, uuid, text, text) TO service_role;

CREATE FUNCTION public.record_paddle_live_event(p_event jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO private.paddle_live_events
    (event_id, kind, occurred_at, transaction_id, subscription_id, price_id, valid_from, valid_until, cancel_at, terminal, renewal, adjustment_id, amount, currency)
  VALUES (
    p_event->>'eventId', p_event->>'kind', (p_event->>'occurredAt')::timestamptz,
    p_event->>'transactionId', p_event->>'subscriptionId', p_event->>'priceId',
    (p_event->>'validFrom')::timestamptz, (p_event->>'validUntil')::timestamptz,
    (p_event->>'cancelAt')::timestamptz, coalesce((p_event->>'terminal')::boolean, false),
    coalesce((p_event->>'renewal')::boolean, false),
    p_event->>'adjustmentId', (p_event->>'amount')::bigint, p_event->>'currency'
  )
  ON CONFLICT (event_id) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.record_paddle_live_event(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_paddle_live_event(jsonb) TO service_role;

CREATE FUNCTION private.paddle_live_access_v1(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH owned AS (
    SELECT DISTINCT ON (paid.subscription_id)
      paid.subscription_id, paid.transaction_id, attempt.price_id, attempt.plan
    FROM private.paddle_live_attempts attempt
    JOIN private.paddle_live_events paid
      ON paid.transaction_id = attempt.transaction_id AND paid.kind = 'payment'
      AND paid.price_id = attempt.price_id AND NOT paid.renewal
    WHERE attempt.user_id = p_user
    ORDER BY paid.subscription_id, paid.occurred_at, paid.event_id
  ), periods AS (
    SELECT owned.plan, owned.subscription_id,
      coalesce(paid.valid_from, first_period.valid_from) AS starts_at,
      least(coalesce(paid.valid_until, first_period.valid_until), terminal.cancel_at, state.cancel_at) AS ends_at,
      terminal.cancel_at IS NOT NULL OR state.cancel_at IS NOT NULL AS ends_after_cancel
    FROM owned
    JOIN private.paddle_live_events paid ON paid.subscription_id = owned.subscription_id
      AND paid.kind = 'payment' AND paid.price_id = owned.price_id
      AND (paid.transaction_id = owned.transaction_id OR paid.renewal)
    LEFT JOIN LATERAL (
      SELECT e.valid_from, e.valid_until FROM private.paddle_live_events e
      WHERE e.kind = 'created' AND e.subscription_id = owned.subscription_id
        AND e.transaction_id = owned.transaction_id AND e.transaction_id = paid.transaction_id
        AND e.price_id = owned.price_id
      ORDER BY e.occurred_at, e.event_id LIMIT 1
    ) first_period ON paid.valid_until IS NULL
    LEFT JOIN LATERAL (
      SELECT min(e.cancel_at) AS cancel_at FROM private.paddle_live_events e
      WHERE e.kind = 'subscription' AND e.subscription_id = owned.subscription_id AND e.terminal
    ) terminal ON true
    LEFT JOIN LATERAL (
      SELECT e.cancel_at FROM private.paddle_live_events e
      WHERE e.kind = 'subscription' AND e.subscription_id = owned.subscription_id AND NOT e.terminal
      ORDER BY e.occurred_at DESC, e.event_id DESC LIMIT 1
    ) state ON true
    WHERE coalesce((
      SELECT sum(refund.amount)
      FROM (
        SELECT DISTINCT ON (e.adjustment_id) e.amount
        FROM private.paddle_live_events e
        WHERE e.kind = 'refund' AND e.transaction_id = paid.transaction_id AND e.currency = paid.currency
        ORDER BY e.adjustment_id, e.occurred_at DESC, e.event_id DESC
      ) refund
    ), 0) < paid.amount
  )
  SELECT coalesce((
    SELECT jsonb_build_object('active', true, 'plan', plan, 'validUntil', ends_at, 'endsAfterCancel', ends_after_cancel, 'subscriptionId', subscription_id)
    FROM periods WHERE starts_at <= statement_timestamp() AND ends_at > statement_timestamp()
      AND starts_at IS NOT NULL
    ORDER BY ends_at DESC, plan, subscription_id LIMIT 1
  ), jsonb_strip_nulls(jsonb_build_object('active', false, 'subscriptionId', (
    SELECT subscription_id FROM owned
    JOIN private.paddle_live_attempts attempt USING (transaction_id)
    ORDER BY attempt.created_at DESC, owned.subscription_id LIMIT 1
  ))));
$$;

REVOKE ALL ON FUNCTION private.paddle_live_access_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.read_paddle_live_access()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT private.paddle_live_access_v1((SELECT auth.uid()));
$$;
REVOKE ALL ON FUNCTION public.read_paddle_live_access() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.read_paddle_live_access() TO authenticated;

NOTIFY pgrst, 'reload schema';

CREATE TABLE private.paddle_live_checkout_reservations (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  claim_id uuid NOT NULL UNIQUE,
  plan text NOT NULL CHECK (plan IN ('month','year')),
  price_id text NOT NULL CHECK (price_id ~ '^pri_[a-z0-9]{26}$'),
  state text NOT NULL CHECK (state IN ('creating','ready')),
  transaction_id text UNIQUE CHECK (transaction_id ~ '^txn_[a-z0-9]{26}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK ((state='creating' AND transaction_id IS NULL) OR (state='ready' AND transaction_id IS NOT NULL))
);
ALTER TABLE private.paddle_live_checkout_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.paddle_live_checkout_reservations FROM PUBLIC, anon, authenticated, service_role;

-- A reservation never expires automatically: a timed-out provider create may
-- still succeed. Recovery must establish its outcome before releasing it.
CREATE FUNCTION public.claim_paddle_live_checkout(p_user uuid,p_claim uuid,p_plan text,p_price text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r private.paddle_live_checkout_reservations%ROWTYPE;
BEGIN
  IF p_user IS NULL OR p_claim IS NULL OR p_plan NOT IN ('month','year') OR p_price !~ '^pri_[a-z0-9]{26}$' THEN
    RAISE EXCEPTION 'invalid_checkout_claim' USING ERRCODE='22023';
  END IF;
  IF (private.paddle_live_access_v1(p_user)->>'active')::boolean IS TRUE THEN
    RETURN jsonb_build_object('status','active');
  END IF;
  INSERT INTO private.paddle_live_checkout_reservations(user_id,claim_id,plan,price_id,state)
  VALUES(p_user,p_claim,p_plan,p_price,'creating') ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO STRICT r FROM private.paddle_live_checkout_reservations WHERE user_id=p_user FOR UPDATE;
  IF (private.paddle_live_access_v1(p_user)->>'active')::boolean IS TRUE THEN
    RETURN jsonb_build_object('status','active');
  END IF;
  IF r.claim_id=p_claim AND r.state='creating' THEN RETURN jsonb_build_object('status','claimed'); END IF;
  IF r.state='ready' AND r.plan=p_plan AND r.price_id=p_price THEN
    RETURN jsonb_build_object('status','resume','transactionId',r.transaction_id,'priceId',r.price_id);
  END IF;
  RETURN jsonb_build_object('status','pending');
END;
$$;
CREATE FUNCTION public.bind_paddle_live_checkout(p_user uuid,p_claim uuid,p_transaction text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r private.paddle_live_checkout_reservations%ROWTYPE;
BEGIN
  SELECT * INTO r FROM private.paddle_live_checkout_reservations WHERE user_id=p_user FOR UPDATE;
  IF NOT FOUND OR r.claim_id IS DISTINCT FROM p_claim THEN
    RAISE EXCEPTION 'checkout_claim_mismatch' USING ERRCODE='42501';
  END IF;
  IF r.state='ready' AND r.transaction_id=p_transaction THEN RETURN; END IF;
  IF r.state<>'creating' OR p_transaction IS NULL OR p_transaction !~ '^txn_[a-z0-9]{26}$' THEN
    RAISE EXCEPTION 'checkout_claim_invalid_state' USING ERRCODE='22023';
  END IF;
  INSERT INTO private.paddle_live_attempts(transaction_id,user_id,price_id,plan)
  VALUES(p_transaction,p_user,r.price_id,r.plan);
  UPDATE private.paddle_live_checkout_reservations SET state='ready',transaction_id=p_transaction WHERE user_id=p_user;
END;
$$;
-- Server-only lookup for explicit recovery, scoped to the authenticated account
-- by the application. It never guesses the outcome of an in-flight create.
CREATE FUNCTION public.read_paddle_live_checkout_reservation(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('state',r.state,'plan',r.plan,'priceId',r.price_id,'transactionId',r.transaction_id)
  FROM private.paddle_live_checkout_reservations r WHERE r.user_id=p_user;
$$;
REVOKE ALL ON FUNCTION public.read_paddle_live_checkout_reservation(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_paddle_live_checkout_reservation(uuid) TO service_role;
-- Only the service may call this after verifying cancellation at Paddle.
-- Preserve the attempt and event ledger; removing the claim never deletes money facts.
CREATE FUNCTION public.release_canceled_paddle_live_checkout(p_user uuid,p_transaction text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  DELETE FROM private.paddle_live_checkout_reservations r
  WHERE r.user_id=p_user AND r.state='ready' AND r.transaction_id=p_transaction
    AND NOT EXISTS (SELECT 1 FROM private.paddle_live_events e WHERE e.transaction_id=p_transaction AND e.kind='payment');
  IF FOUND THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM private.paddle_live_attempts a WHERE a.user_id=p_user AND a.transaction_id=p_transaction)
    AND NOT EXISTS (SELECT 1 FROM private.paddle_live_events e WHERE e.transaction_id=p_transaction AND e.kind='payment')
    AND NOT EXISTS (SELECT 1 FROM private.paddle_live_checkout_reservations r WHERE r.user_id=p_user AND r.transaction_id=p_transaction);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_paddle_live_checkout(uuid,uuid,text,text), public.bind_paddle_live_checkout(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_paddle_live_checkout(uuid,uuid,text,text), public.bind_paddle_live_checkout(uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.release_canceled_paddle_live_checkout(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_canceled_paddle_live_checkout(uuid,text) TO service_role;


CREATE OR REPLACE FUNCTION private.effective_learning_tier_v1(p_user uuid,p_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN legacy.tier IN ('premium','admin') THEN legacy.tier
    WHEN private.manual_premium_until_v1(p_user,p_at) IS NOT NULL THEN 'premium'
    WHEN (private.paddle_live_access_v1(p_user)->>'active')::boolean THEN 'premium'
    ELSE coalesce(legacy.tier,'free')
  END
  FROM (SELECT (SELECT subscription_tier FROM public.user_settings WHERE user_id=p_user) AS tier) legacy;
$$;

CREATE OR REPLACE FUNCTION private.read_assistant_allowances_v1(p_user uuid,p_allow_sandbox boolean,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH availability AS (
    SELECT coalesce(a.ai_replies,d.ai_replies) AS ai_replies,
      coalesce(a.dictations,d.dictations) AS dictations,
      greatest(0,100-coalesce(m.meaning_count,0)) AS remaining_meanings,
      private.manual_premium_until_v1(p_user,p_at) AS manual_until,
      coalesce(s.subscription_tier IN ('premium','admin'),false) AS legacy_premium
    FROM private.assistant_allowance_defaults d
    LEFT JOIN private.assistant_allowance_accounts a ON a.user_id=p_user
    LEFT JOIN private.personal_meaning_usage m ON m.user_id=p_user
    LEFT JOIN public.user_settings s ON s.user_id=p_user
    WHERE d.singleton
  ), expired AS (
    SELECT count(*) FILTER (WHERE feature='ai_reply') AS ai_replies,
      count(*) FILTER (WHERE feature='dictation') AS dictations
    FROM private.assistant_allowance_operations
    WHERE user_id=p_user AND state='reserved' AND expires_at<=p_at AND charged
  )
  SELECT jsonb_build_object(
    'premium', legacy_premium OR manual_until IS NOT NULL OR
      (private.paddle_live_access_v1(p_user)->>'active')::boolean OR
      CASE WHEN p_allow_sandbox IS TRUE THEN (private.paddle_sandbox_access_v1(p_user)->>'active')::boolean ELSE false END,
    'manualUntil',manual_until,
    'aiRepliesRemaining',availability.ai_replies+expired.ai_replies,
    'dictationsRemaining',availability.dictations+expired.dictations,
    'personalMeaningsRemaining',remaining_meanings
  )
  FROM availability CROSS JOIN expired;
$$;


COMMIT;
