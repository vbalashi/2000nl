\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000401');
DO $$
DECLARE
  u constant uuid := '00000000-0000-4000-8000-000000000401';
  a constant uuid := '00000000-0000-4000-8000-000000000402';
  b constant uuid := '00000000-0000-4000-8000-000000000403';
  price constant text := 'pri_'||repeat('p',26);
  txn constant text := 'txn_'||repeat('t',26);
BEGIN
  IF public.claim_paddle_live_checkout(u,a,'month',price)->>'status'<>'claimed' THEN RAISE EXCEPTION 'first claim denied'; END IF;
  IF public.claim_paddle_live_checkout(u,b,'month',price)->>'status'<>'pending' THEN RAISE EXCEPTION 'second claim granted'; END IF;
  BEGIN
    PERFORM public.bind_paddle_live_checkout(u,b,txn);
    RAISE EXCEPTION 'foreign claim bound';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF public.read_paddle_live_checkout_reservation(u)->>'state'<>'creating' THEN RAISE EXCEPTION 'creating claim not visible for recovery'; END IF;
  PERFORM public.bind_paddle_live_checkout(u,a,txn);
  IF public.read_paddle_live_checkout_reservation(u)->>'transactionId'<>txn THEN RAISE EXCEPTION 'ready claim not visible for recovery'; END IF;
  PERFORM public.bind_paddle_live_checkout(u,a,txn);
  IF public.claim_paddle_live_checkout(u,b,'month',price) IS DISTINCT FROM jsonb_build_object('status','resume','transactionId',txn,'priceId',price) THEN
    RAISE EXCEPTION 'same offer does not resume owned checkout';
  END IF;
  IF public.claim_paddle_live_checkout(u,b,'month','pri_'||repeat('n',26))->>'status'<>'pending' THEN
    RAISE EXCEPTION 'changed displayed price resumed old checkout';
  END IF;
  IF public.claim_paddle_live_checkout(u,b,'year','pri_'||repeat('y',26))->>'status'<>'pending' THEN
    RAISE EXCEPTION 'different offer bypassed reservation';
  END IF;
  IF NOT public.release_canceled_paddle_live_checkout(u,txn) OR NOT public.release_canceled_paddle_live_checkout(u,txn) THEN
    RAISE EXCEPTION 'verified cancellation release is not replayable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.paddle_live_attempts WHERE transaction_id=txn) THEN
    RAISE EXCEPTION 'release deleted the durable checkout ownership';
  END IF;
  IF public.claim_paddle_live_checkout(u,b,'year','pri_'||repeat('y',26))->>'status'<>'claimed' THEN
    RAISE EXCEPTION 'released checkout blocks new plan';
  END IF;
  IF has_function_privilege('authenticated','public.claim_paddle_live_checkout(uuid,uuid,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.read_paddle_live_checkout_reservation(uuid)','EXECUTE')
    OR has_table_privilege('authenticated','private.paddle_live_checkout_reservations','SELECT') THEN
    RAISE EXCEPTION 'browser role can inspect or modify reservations';
  END IF;
END;
$$;
ROLLBACK;
