-- The admin API verifies the owner session and audits each read before delivery.
BEGIN;
CREATE FUNCTION public.admin_model_usage_v1(
  p_days integer, p_service text, p_operation text, p_account uuid, p_page integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  until_at timestamptz := statement_timestamp();
  since_at timestamptz := until_at - p_days * interval '24 hours';
  report jsonb;
BEGIN
  IF p_days IS NULL OR p_days NOT IN (1,7,30) OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 100000
    OR p_service NOT IN ('2000nl','pontix','pontix_test','audiofilms','dictionary_worker','other')
    OR p_operation NOT IN ('translate','lookup','dictionary','draft','article','assistant',
      'reader_discussion','clarify_selection','caption_discussion','dictionary_job') THEN
    RAISE EXCEPTION 'invalid_usage_filter';
  END IF;

  WITH requests AS (
    SELECT r.request_id,r.account_id,r.client,r.operation,r.duration_ms,r.cached,r.pending,r.http_status,
      date_trunc('hour',r.started_at AT TIME ZONE 'UTC') AS utc_hour,
      CASE WHEN r.client='pontix_chrome' THEN 'pontix'
           WHEN r.client='pontix_chrome_reader_test' THEN 'pontix_test'
           WHEN r.client IN ('audiofilms_server','audiofilms_web','audiofilms_chrome') THEN 'audiofilms'
           ELSE r.client END AS service
    FROM private.model_requests r
    WHERE r.started_at >= since_at AND r.started_at < until_at
      AND (p_account IS NULL OR r.account_id=p_account)
      AND (p_operation IS NULL OR r.operation=p_operation)
  ), attempts AS MATERIALIZED (
    SELECT r.*,a.attempt,a.provider,a.model,a.status,a.input_tokens,a.output_tokens,
      a.input_characters,a.cached_input_tokens,a.reasoning_tokens
    FROM requests r LEFT JOIN private.model_attempts a USING (request_id)
    WHERE p_service IS NULL OR service=p_service
  ), per_request AS (
    SELECT request_id,account_id,client,operation,duration_ms,cached,pending,http_status,utc_hour,service,
      count(attempt) AS calls,
      count(*) FILTER (WHERE provider<>'deepl' AND (input_tokens IS NULL OR output_tokens IS NULL)) AS missing,
      sum(input_tokens) AS tokens_in,sum(output_tokens) AS tokens_out,
      sum(input_characters) FILTER (WHERE provider='deepl') AS chars
    FROM attempts GROUP BY request_id,account_id,client,operation,duration_ms,cached,pending,http_status,utc_hour,service
  ), groups AS (
    SELECT CASE WHEN grouping(service)=0 THEN 'services' WHEN grouping(operation)=0 THEN 'operations'
        WHEN grouping(client)=0 THEN 'clients' WHEN grouping(account_id)=0 THEN 'accounts'
        WHEN grouping(utc_hour)=0 THEN 'hours' ELSE 'total' END AS dimension,
      coalesce(service,operation,client,account_id::text,to_char(utc_hour,'YYYY-MM-DD"T"HH24:00:00"Z"')) AS key,
      count(*) AS requests,count(*) FILTER (WHERE cached) AS cached,
      count(*) FILTER (WHERE pending) AS pending,count(*) FILTER (WHERE http_status>=400) AS failed,
      round(avg(duration_ms)) AS avg_ms,coalesce(sum(calls),0) AS calls,coalesce(sum(missing),0) AS missing,
      sum(tokens_in) AS tokens_in,sum(tokens_out) AS tokens_out,sum(chars) AS chars
    FROM per_request
    GROUP BY GROUPING SETS ((),(service),(operation),(client),(account_id),(utc_hour))
  ), accounts AS (
    SELECT * FROM groups WHERE dimension='accounts' AND key IS NOT NULL
    ORDER BY coalesce(tokens_in,0)+coalesce(tokens_out,0) DESC,requests DESC,key
    LIMIT 25 OFFSET (p_page-1)*25
  ), models AS (
    SELECT provider,model,count(*) AS calls,
      count(*) FILTER (WHERE status IS NULL OR status>=400) AS failed,
      count(*) FILTER (WHERE provider<>'deepl' AND (input_tokens IS NULL OR output_tokens IS NULL)) AS missing,
      count(cached_input_tokens) AS cached_reports,count(input_characters) AS character_reports,
      sum(input_tokens) AS tokens_in,sum(output_tokens) AS tokens_out,
      sum(cached_input_tokens) AS cached_in,sum(reasoning_tokens) AS reasoning,sum(input_characters) AS chars
    FROM attempts WHERE attempt IS NOT NULL GROUP BY provider,model
  ), top_models AS (
    SELECT * FROM models ORDER BY calls DESC,provider,model LIMIT 100
  )
  SELECT jsonb_build_object(
    'since',since_at,'until',until_at,
    'total',(SELECT to_jsonb(g)-'dimension'-'key' FROM groups g WHERE dimension='total'),
    'accounts',coalesce((SELECT jsonb_agg(to_jsonb(a)-'dimension'
      ORDER BY coalesce(tokens_in,0)+coalesce(tokens_out,0) DESC,requests DESC,key) FROM accounts a),'[]'),
    'accountCount',(SELECT count(*) FROM groups WHERE dimension='accounts' AND key IS NOT NULL),
    'models',coalesce((SELECT jsonb_agg(m ORDER BY calls DESC,provider,model) FROM top_models m),'[]'),
    'modelCount',(SELECT count(*) FROM models),
    'services',coalesce(jsonb_agg(to_jsonb(g)-'dimension' ORDER BY requests DESC,key) FILTER (WHERE dimension='services'),'[]'),
    'operations',coalesce(jsonb_agg(to_jsonb(g)-'dimension' ORDER BY requests DESC,key) FILTER (WHERE dimension='operations'),'[]'),
    'clients',coalesce(jsonb_agg(to_jsonb(g)-'dimension' ORDER BY requests DESC,key) FILTER (WHERE dimension='clients'),'[]'),
    'hours',coalesce(jsonb_agg(to_jsonb(g)-'dimension' ORDER BY key) FILTER (WHERE dimension='hours'),'[]')
  ) INTO report FROM groups g WHERE dimension IN ('services','operations','clients','hours');
  RETURN report;
END $$;
REVOKE ALL ON FUNCTION public.admin_model_usage_v1(integer,text,text,uuid,integer)
  FROM PUBLIC,anon,authenticated,authenticator,supabase_auth_admin,service_role;
GRANT EXECUTE ON FUNCTION public.admin_model_usage_v1(integer,text,text,uuid,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
