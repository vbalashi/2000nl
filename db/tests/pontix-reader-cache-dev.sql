-- Disposable development database only. No committed writes.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE
  learner uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid();
  key text:=md5(learner::text)||md5(other::text);
  limits jsonb:='{"accountRequests":20,"globalRequests":10000,"accountCharacters":50000,"globalCharacters":1000000000,"accountConcurrency":2,"globalConcurrency":128}';
  tag jsonb:='{"cacheClass":"pontix-reader-v1","source":"nl","translations":[]}';
  claim jsonb;
  stamp timestamptz;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(learner,learner||'@example.invalid'),(other,other||'@example.invalid');
  claim:=public.begin_reader_work_v1('text',key,learner,10,limits);
  ASSERT claim->>'status'='claimed';
  ASSERT public.begin_reader_work_v1('text',key,learner,10,limits)->>'status'='pending';
  ASSERT public.finish_provider_work_v1('text',key,(claim->>'leaseToken')::uuid,tag,NULL);
  UPDATE private.provider_work SET updated_at=statement_timestamp()-interval '719 hours' WHERE identity=key RETURNING updated_at INTO stamp;
  ASSERT public.begin_reader_work_v1('text',key,learner,10,limits)->'result'=tag;
  ASSERT (SELECT updated_at=stamp FROM private.provider_work WHERE identity=key);
  ASSERT (SELECT requests=1 FROM private.provider_admission_windows WHERE subject=learner::text);
  UPDATE private.provider_work SET updated_at=statement_timestamp()-interval '720 hours' WHERE identity=key;
  BEGIN
    PERFORM public.begin_reader_work_v1('text',key,other,10,limits);
    RAISE EXCEPTION 'cross-account hit';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  claim:=public.begin_reader_work_v1('text',key,learner,10,limits);
  ASSERT claim->>'status'='claimed';
  ASSERT (SELECT requests=2 FROM private.provider_admission_windows WHERE subject=learner::text);
  INSERT INTO private.provider_work(kind,identity,account_id,status,attempt,available_at,result,updated_at)
  SELECT 'text',md5(key||i)||md5(i::text),learner,'ready',1,now(),
    CASE WHEN i=1002 THEN '{"legacy":true}'::jsonb ELSE tag END,statement_timestamp()-interval '40 days'
    FROM generate_series(1,1002) i;
  ASSERT private.expire_reader_work_v1()=1000;
  ASSERT (SELECT count(*)=2 FROM private.provider_work WHERE account_id=learner AND status='ready');
  PERFORM provider_housekeeping.run_provider_housekeeping_v1((SELECT system_identifier::text FROM pg_control_system()));
  ASSERT (SELECT count(*)=2 FROM private.provider_work WHERE account_id=learner);
  ASSERT EXISTS(SELECT FROM private.provider_work WHERE account_id=learner AND result->>'legacy'='true');
  ASSERT EXISTS(SELECT FROM private.provider_work WHERE identity=key AND status='pending');
END
$test$;
ROLLBACK;
