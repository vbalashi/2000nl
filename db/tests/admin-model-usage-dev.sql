-- Only for an isolated test database with a synthetic QA account.
BEGIN;
DO $fixture$
DECLARE
  account uuid;
  started timestamptz := now()-interval '1 minute';
BEGIN
 SELECT id INTO STRICT account FROM auth.users WHERE raw_app_meta_data->>'is_qa_test_user'='true' LIMIT 1;
 PERFORM set_config('test.usage_account',account::text,true);
 PERFORM public.record_model_usage_v1(gen_random_uuid(),account,started,'pontix_chrome','translate',200,500,false,false,
   '[{"provider":"openai","model":"small","status":429},
    {"provider":"azure_openai","model":"small","status":200,"inputTokens":100,"cachedInputTokens":30,"outputTokens":40,"reasoningTokens":10}]');
 PERFORM public.record_model_usage_v1(gen_random_uuid(),account,started,'pontix_chrome','lookup',200,4,true,false,'[]');
 PERFORM public.record_model_usage_v1(gen_random_uuid(),account,started,'audiofilms_server','translate',200,3,NULL,false,
   '[{"provider":"deepl","status":200,"inputCharacters":21}]');
 PERFORM public.record_model_usage_v1(gen_random_uuid(),account,started,'audiofilms_web','translate',503,3,false,false,'[]');
 PERFORM public.record_model_usage_v1(gen_random_uuid(),NULL,started,'dictionary_worker','dictionary_job',200,3,NULL,false,'[]');
 INSERT INTO private.model_requests(request_id,account_id,started_at,client,operation,http_status,duration_ms,pending)
 VALUES (gen_random_uuid(),account,started-interval '2 days','pontix_chrome_reader_test','translate',202,10,true),
        (gen_random_uuid(),account,started-interval '31 days','2000nl','lookup',200,10,false);
END $fixture$;
SET LOCAL ROLE service_role;
DO $rpc$
DECLARE
 account uuid := current_setting('test.usage_account')::uuid;
 report jsonb := public.admin_model_usage_v1(p_days=>1,p_service=>'pontix',p_operation=>NULL,p_account=>account,p_page=>1);
BEGIN
 IF (report @> jsonb_build_object('total','{"requests":2,"cached":1,"calls":2,"tokens_in":100,"tokens_out":40,"missing":1,"avg_ms":252}'::jsonb,
    'accounts',jsonb_build_array(jsonb_build_object('key',account,'requests',2)),
    'hours','[{"requests":2,"calls":2}]'::jsonb,
    'models','[{"provider":"openai","tokens_in":null,"failed":1},{"provider":"azure_openai","reasoning":10,"cached_in":30}]'::jsonb)) IS NOT TRUE
 THEN RAISE EXCEPTION 'incorrect_request_or_attempt_grain'; END IF;
 IF (public.admin_model_usage_v1(30,NULL,'translate',account,2) @>
   '{"total":{"requests":4,"calls":3,"chars":21,"pending":1,"failed":1,"missing":1},
     "services":[{"key":"audiofilms","requests":2},{"key":"pontix_test","requests":1}],
     "models":[{"provider":"deepl","chars":21,"missing":0}],"accountCount":1}'::jsonb) IS NOT TRUE
   OR public.admin_model_usage_v1(30,NULL,NULL,account,2)->'accounts' IS DISTINCT FROM '[]'::jsonb
   OR public.admin_model_usage_v1(30,'dictionary_worker',NULL,NULL,1)->>'accountCount' IS DISTINCT FROM '0'
   OR public.admin_model_usage_v1(30,'2000nl',NULL,account,1)#>>'{total,requests}' IS DISTINCT FROM '0'
 THEN RAISE EXCEPTION 'invalid_aggregation_or_filter'; END IF;
 BEGIN
   PERFORM public.admin_model_usage_v1(31,NULL,NULL,NULL,1);
   RAISE EXCEPTION 'invalid period allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'invalid_usage_filter' THEN RAISE; END IF; END;
END $rpc$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $deny$
BEGIN
 BEGIN
   PERFORM public.admin_model_usage_v1(7,NULL,NULL,NULL,1);
   RAISE EXCEPTION 'direct client access allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $deny$;
RESET ROLE;
ROLLBACK;
