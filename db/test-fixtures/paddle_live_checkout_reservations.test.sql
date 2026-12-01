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
DO $fixture$
DECLARE
  learner uuid := gen_random_uuid();
  old_claim uuid := gen_random_uuid();
  new_claim uuid := gen_random_uuid();
  other_claim uuid := gen_random_uuid();
  old_payment text := 'txn_' || repeat('x', 26);
  first_price text := 'pri_' || repeat('q',26);
  other_price text := 'pri_' || repeat('w',26);
  subscription text := 'sub_' || repeat('x',26);
  second_payment text := 'txn_' || repeat('z',26);
  second_subscription text := 'sub_' || repeat('z',26);
  before_result text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(learner,'repurchase-fixture-' || learner::text || '@qa.invalid');
  IF public.claim_paddle_live_checkout_v2(learner,old_claim,'month',first_price,NULL)->>'status' IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'fixture first claim was not accepted';
  END IF;
  PERFORM public.bind_paddle_live_checkout(learner,old_claim,old_payment);
  INSERT INTO private.paddle_live_events
    (event_id,kind,occurred_at,transaction_id,subscription_id,price_id,valid_from,valid_until,amount,currency)
  VALUES ('evt_' || repeat('x',26),'payment',now(),old_payment,subscription,first_price,NULL,NULL,600,'EUR');
  IF (private.paddle_live_access_v1(learner)->>'active')::boolean IS DISTINCT FROM false
    OR public.claim_paddle_live_checkout_v2(learner,new_claim,'year',other_price,NULL)->>'status' IS DISTINCT FROM 'pending'
    OR public.claim_paddle_live_checkout_v2(learner,new_claim,'year',other_price,second_subscription)->>'status' IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'a paid checkout without matching cancellation could be replaced before Premium projection';
  END IF;
  PERFORM public.record_paddle_live_event(jsonb_build_object(
    'eventId','evt_' || repeat('s',26),'kind','created','occurredAt',now(),
    'transactionId',old_payment,'subscriptionId',subscription,'priceId',first_price,
    'validFrom',now()-interval '1 hour','validUntil',now()+interval '30 days'));
  IF public.claim_paddle_live_checkout_v2(learner,new_claim,'year',other_price,subscription)->>'status' IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'an active subscriber could open a new checkout';
  END IF;
  INSERT INTO private.paddle_live_events (event_id,kind,occurred_at,subscription_id,cancel_at,terminal)
  VALUES ('evt_' || repeat('y',26),'subscription',now(),subscription,now()-interval '1 second',true);
  IF (private.paddle_live_access_v1(learner)->>'active')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'fixture canceled access was not inactive';
  END IF;
  IF public.claim_enabled_paddle_live_checkout_v2(learner,new_claim,'year',other_price,subscription)->>'status'
      IS DISTINCT FROM 'disabled' THEN
    RAISE EXCEPTION 'production checkout bypassed the learner flag';
  END IF;
  before_result:=public.claim_paddle_live_checkout_v2(learner,new_claim,'year',other_price,subscription)->>'status';
  IF before_result IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'assert-repurchase: expected a new claim, got %', before_result;
  END IF;
  IF public.claim_paddle_live_checkout_v2(learner,other_claim,'month',first_price,subscription)->>'status' IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'new unresolved claim did not stay protected';
  END IF;
  IF NOT EXISTS (SELECT FROM private.paddle_live_attempts WHERE transaction_id=old_payment AND user_id=learner)
    OR NOT EXISTS (SELECT FROM private.paddle_live_events WHERE transaction_id=old_payment AND kind='payment') THEN
    RAISE EXCEPTION 'settled payment history changed';
  END IF;
  PERFORM public.bind_paddle_live_checkout(learner,new_claim,second_payment);
  IF public.claim_paddle_live_checkout_v2(learner,other_claim,'year',other_price,subscription)
    IS DISTINCT FROM jsonb_build_object('status','resume','transactionId',second_payment,'priceId',other_price) THEN
    RAISE EXCEPTION 'retry did not resume the replacement transaction';
  END IF;
  PERFORM public.record_paddle_live_event(jsonb_build_object(
    'eventId','evt_' || repeat('z',26),'kind','payment','occurredAt',now(),
    'transactionId',second_payment,'subscriptionId',second_subscription,'priceId',other_price,
    'validFrom',now()-interval '1 minute','validUntil',now()+interval '1 year','amount',6000,'currency','EUR'));
  IF private.paddle_live_access_v1(learner)->>'subscriptionId' IS DISTINCT FROM second_subscription
    OR private.effective_learning_tier_v1(learner,now()) IS DISTINCT FROM 'premium' THEN
    RAISE EXCEPTION 'second payment did not restore Premium';
  END IF;
  RAISE NOTICE 'verified paid reservation replacement, active protection, single unresolved claim, and payment history';
END
$fixture$;
ROLLBACK;
