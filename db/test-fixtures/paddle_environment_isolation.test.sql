-- Run against a disposable database containing the Sandbox and live ledgers.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('00000000-0000-4000-8000-000000000201'),
  ('00000000-0000-4000-8000-000000000202');
DO $$
DECLARE
  owner_id constant uuid := '00000000-0000-4000-8000-000000000201';
  other_id constant uuid := '00000000-0000-4000-8000-000000000202';
  txn constant text := 'txn_' || repeat('a',26);
  price constant text := 'pri_' || repeat('b',26);
  event jsonb := jsonb_build_object('eventId','evt_'||repeat('c',26), 'kind','payment',
    'occurredAt',statement_timestamp(), 'transactionId',txn,
    'subscriptionId','sub_'||repeat('d',26), 'priceId',price, 'amount',600,
    'currency','EUR', 'validFrom',statement_timestamp()-interval '1 minute',
    'validUntil',statement_timestamp()+interval '1 month');
BEGIN
  PERFORM public.register_paddle_sandbox_attempt(txn,owner_id,price,'month');
  PERFORM public.record_paddle_sandbox_event(event);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF (public.read_paddle_sandbox_access()->>'active')::boolean IS NOT TRUE OR
     (public.read_paddle_live_access()->>'active')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'sandbox payment escaped its environment';
  END IF;
  PERFORM public.register_paddle_live_attempt(txn,other_id,price,'month');
  PERFORM public.record_paddle_live_event(event);
  IF (public.read_paddle_live_access()->>'active')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'sandbox owner obtained another account live payment';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
  IF (public.read_paddle_live_access()->>'active')::boolean IS NOT TRUE OR
     (public.read_paddle_sandbox_access()->>'active')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'live payment escaped its owner or environment';
  END IF;
END;
$$;
ROLLBACK;
