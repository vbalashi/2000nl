-- Run against a disposable full DB401 installation plus the draft live migrations.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000301');
DO $$
DECLARE
  owner_id constant uuid := '00000000-0000-4000-8000-000000000301';
  txn constant text := 'txn_' || repeat('a',26);
  price constant text := 'pri_' || repeat('b',26);
  sub constant text := 'sub_' || repeat('c',26);
BEGIN
  IF private.effective_learning_tier_v1(owner_id,statement_timestamp()) <> 'free'
    OR (private.read_assistant_allowances_v1(owner_id,false,statement_timestamp())->>'premium')::boolean THEN
    RAISE EXCEPTION 'new account is not free';
  END IF;
  PERFORM public.register_paddle_live_attempt(txn,owner_id,price,'month');
  PERFORM public.record_paddle_live_event(jsonb_build_object('eventId','evt_'||repeat('d',26), 'kind','payment',
    'occurredAt',statement_timestamp(), 'transactionId',txn,'subscriptionId',sub,'priceId',price,'amount',600,
    'currency','EUR','validFrom',statement_timestamp()-interval '1 minute','validUntil',statement_timestamp()+interval '1 month'));
  IF private.effective_learning_tier_v1(owner_id,statement_timestamp()) <> 'premium'
    OR NOT (private.read_assistant_allowances_v1(owner_id,false,statement_timestamp())->>'premium')::boolean THEN
    RAISE EXCEPTION 'live payment failed to grant both learning tier and assistant access';
  END IF;
  PERFORM public.record_paddle_live_event(jsonb_build_object('eventId','evt_'||repeat('e',26), 'kind','refund',
    'occurredAt',statement_timestamp(), 'transactionId',txn,'adjustmentId','adj_'||repeat('f',26),'amount',600,'currency','EUR'));
  IF private.effective_learning_tier_v1(owner_id,statement_timestamp()) <> 'free'
    OR (private.read_assistant_allowances_v1(owner_id,false,statement_timestamp())->>'premium')::boolean THEN
    RAISE EXCEPTION 'refund failed to revoke live access';
  END IF;
END;
$$;
ROLLBACK;
