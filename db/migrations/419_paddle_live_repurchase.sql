BEGIN;

CREATE OR REPLACE FUNCTION public.claim_paddle_live_checkout(p_user uuid,p_claim uuid,p_plan text,p_price text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r private.paddle_live_checkout_reservations%ROWTYPE;
BEGIN
  IF p_user IS NULL OR p_claim IS NULL OR p_plan NOT IN ('month','year') OR p_price !~ '^pri_[a-z0-9]{26}$' THEN
    RAISE EXCEPTION 'invalid_checkout_claim' USING ERRCODE='22023';
  END IF;
  IF (private.paddle_live_access_v1(p_user)->>'active')::boolean IS TRUE THEN
    RETURN jsonb_build_object('status','active');
  END IF;
  -- The API checks Paddle cancellation before claiming another checkout.
  -- Atomically replace only a ready reservation backed by its owner's payment.
  INSERT INTO private.paddle_live_checkout_reservations AS reserved
    (user_id, claim_id, plan, price_id, state)
  VALUES (p_user, p_claim, p_plan, p_price, 'creating')
  ON CONFLICT (user_id) DO UPDATE SET
    claim_id = EXCLUDED.claim_id,
    plan = EXCLUDED.plan,
    price_id = EXCLUDED.price_id,
    state = EXCLUDED.state,
    transaction_id = NULL,
    created_at = EXCLUDED.created_at
  WHERE reserved.state = 'ready'
    AND EXISTS (
      SELECT 1
      FROM private.paddle_live_attempts attempt
      JOIN private.paddle_live_events paid
        ON paid.transaction_id = attempt.transaction_id
        AND paid.price_id = attempt.price_id AND paid.kind = 'payment' AND NOT paid.renewal
      WHERE attempt.transaction_id = reserved.transaction_id
        AND attempt.user_id = reserved.user_id AND attempt.price_id = reserved.price_id
    );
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

COMMIT;
