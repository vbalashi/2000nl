-- Run only on a disposable DB403 installation after the live draft migrations.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  learner uuid := gen_random_uuid();
  dictionary uuid;
  starter uuid;
  outside uuid;
  txn text := 'txn_' || repeat('g',26);
  price text := 'pri_' || repeat('h',26);
  subscription text := 'sub_' || repeat('i',26);
BEGIN
  INSERT INTO auth.users(id,email) VALUES (learner,'live-training-fixture@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  INSERT INTO public.dictionaries(language_code,slug,name,publication_state)
    VALUES ('nl','live-training-fixture','Live fixture','general') RETURNING id INTO dictionary;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,raw,is_nt2_2000)
    VALUES (dictionary,'nl','live-outside','{"definition":"Outside"}',true) RETURNING id INTO outside;
  INSERT INTO public.word_lists(language_code,slug,name)
    VALUES ('nl','live-starter-fixture','Starter') RETURNING id INTO starter;
  UPDATE private.starter_training_config SET collection_id=starter,dictionary_id=dictionary WHERE singleton;
  IF private.entry_access_v1(learner,outside,'train') THEN RAISE EXCEPTION 'free account trained outside starter'; END IF;
  PERFORM public.register_paddle_live_attempt(txn,learner,price,'month');
  PERFORM public.record_paddle_live_event(jsonb_build_object('eventId','evt_'||repeat('j',26),'kind','payment',
    'occurredAt',statement_timestamp(),'transactionId',txn,'subscriptionId',subscription,'priceId',price,
    'amount',600,'currency','EUR','validFrom',statement_timestamp()-interval '1 minute','validUntil',statement_timestamp()+interval '1 month'));
  IF NOT private.entry_access_v1(learner,outside,'train') THEN RAISE EXCEPTION 'paid account cannot train outside starter'; END IF;
  PERFORM public.record_paddle_live_event(jsonb_build_object('eventId','evt_'||repeat('k',26),'kind','refund',
    'occurredAt',statement_timestamp(),'transactionId',txn,'adjustmentId','adj_'||repeat('l',26),'amount',600,'currency','EUR'));
  IF private.entry_access_v1(learner,outside,'train') THEN RAISE EXCEPTION 'fully refunded account retained premium training'; END IF;
END;
$$;
ROLLBACK;
