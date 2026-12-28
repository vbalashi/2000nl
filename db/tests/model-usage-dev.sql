-- Run only against an isolated test database with a synthetic QA account.
BEGIN;
DO $test$
DECLARE
  account uuid;
  id uuid := gen_random_uuid();
  lookup_id uuid := gen_random_uuid();
  bad_id uuid := gen_random_uuid();
  started timestamptz := now();
  sample_calls jsonb := '[{"provider":"openai","model":"small","status":429},
    {"provider":"azure_openai","model":"small","status":200,"inputTokens":100,"cachedInputTokens":30,"outputTokens":40,"reasoningTokens":10}]';
BEGIN
 SELECT u.id INTO STRICT account FROM auth.users u WHERE raw_app_meta_data->>'is_qa_test_user'='true' LIMIT 1;
 INSERT INTO private.model_requests(request_id,account_id,started_at,client,operation,http_status,duration_ms,pending)
 VALUES (bad_id,account,started-interval '31 days','2000nl','assistant',200,1,false);
 IF NOT public.record_model_usage_v1(id,account,started,'pontix_chrome','translate',200,555,false,false,sample_calls)
   OR public.record_model_usage_v1(id,account,started,'audiofilms_web','assistant',200,1,false,false,sample_calls)
   OR NOT public.record_model_usage_v1(lookup_id,account,started,'pontix_chrome','lookup',200,4,true,false,'[]')
 THEN RAISE EXCEPTION 'request_insertion_failed'; END IF;
 IF (SELECT count(*) FROM private.model_attempts WHERE request_id IN (id,lookup_id))<>2
   OR NOT EXISTS (SELECT FROM private.model_requests WHERE request_id=id AND client='pontix_chrome')
   OR NOT EXISTS (SELECT FROM private.model_attempt_hours WHERE account_id=account AND client='pontix_chrome'
     AND provider='azure_openai' AND model='small' AND input_tokens=100 AND cached_input_tokens=30 AND output_tokens=40 AND reasoning_tokens=10)
   OR NOT EXISTS (SELECT FROM private.model_attempt_hours WHERE account_id=account AND client='pontix_chrome'
     AND provider='openai' AND model='small' AND missing_token_usage=1 AND input_tokens IS NULL)
   OR NOT EXISTS (SELECT FROM private.model_request_hours WHERE account_id=account AND operation='lookup' AND cache_hits>0)
   OR NOT EXISTS (SELECT FROM private.model_request_hours WHERE account_id=account AND service='pontix'
     AND operation='translate' AND requests=1 AND attempts=2 AND missing_token_usage=1 AND input_tokens=100)
 THEN RAISE EXCEPTION 'wrong_usage'; END IF;
 IF EXISTS (SELECT FROM private.model_requests WHERE request_id=bad_id) THEN RAISE EXCEPTION 'retention_failed'; END IF;
 BEGIN
   PERFORM public.record_model_usage_v1(bad_id,account,started,'2000nl','assistant',500,23,NULL,false,
     '[{"provider":"openai","inputTokens":-1}]');
   RAISE EXCEPTION 'negative tokens accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS (SELECT FROM private.model_requests WHERE request_id=bad_id) THEN RAISE EXCEPTION 'partial insertion'; END IF;
 INSERT INTO private.model_requests(request_id,account_id,started_at,client,operation,http_status,duration_ms,pending)
 VALUES (bad_id,account,started-interval '31 days','2000nl','assistant',200,1,false);
 INSERT INTO private.model_attempts(request_id,attempt,provider) VALUES (bad_id,1,'gemini');
 PERFORM private.expire_model_usage_v1();
 IF EXISTS (SELECT FROM private.model_attempts WHERE request_id=bad_id)
    OR NOT EXISTS (SELECT FROM private.model_requests WHERE request_id=id)
 THEN RAISE EXCEPTION 'idle_retention_failed'; END IF;
 PERFORM public.record_model_usage_v1(bad_id,NULL,started,'dictionary_worker','dictionary_job',200,3,NULL,false,sample_calls);
 PERFORM public.record_model_usage_v1(gen_random_uuid(),account,started,'audiofilms_server','translate',200,3,NULL,false,
   '[{"provider":"deepl","status":200,"inputCharacters":21}]');
 PERFORM public.record_model_usage_v1(gen_random_uuid(),account,started,'audiofilms_web','translate',200,3,true,false,'[]');
 IF (SELECT sum(requests)=2 AND sum(attempts)=1 AND sum(translation_characters)=21 AND sum(missing_token_usage)=0
     FROM private.model_request_hours WHERE account_id=account AND service='audiofilms') IS NOT TRUE
 THEN RAISE EXCEPTION 'client_rollup_failed'; END IF;
 DELETE FROM private.model_requests WHERE request_id=bad_id;
 IF EXISTS (SELECT FROM private.model_attempts WHERE request_id=bad_id) THEN RAISE EXCEPTION 'orphan attempts'; END IF;
END $test$;
-- Exercise the exposed signature as the restricted service role.
DO $fixture$
DECLARE account uuid;
BEGIN
 SELECT id INTO STRICT account FROM auth.users WHERE raw_app_meta_data->>'is_qa_test_user'='true' LIMIT 1;
 PERFORM set_config('test.usage_account',account::text,true);
END $fixture$;
SET LOCAL ROLE service_role;
DO $rpc$
BEGIN
 IF public.record_model_usage_v1(
   p_request => gen_random_uuid(), p_account => current_setting('test.usage_account')::uuid,
   p_client => 'audiofilms_chrome', p_operation => 'translate', p_started => now(),
   p_duration => 23, p_status => 200, p_cached => true, p_pending => false, p_attempts => '[]'::jsonb
 ) IS NOT TRUE THEN RAISE EXCEPTION 'service_record_failed'; END IF;
 BEGIN
   PERFORM 1 FROM private.model_requests LIMIT 1;
   RAISE EXCEPTION 'service_direct_read_access';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $rpc$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $deny$
BEGIN
 BEGIN
   PERFORM public.record_model_usage_v1(gen_random_uuid(),current_setting('test.usage_account')::uuid,
     now(),'2000nl','assistant',200,1,NULL,false,'[]');
   RAISE EXCEPTION 'client_insert_allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $deny$;
RESET ROLE;
ROLLBACK;
