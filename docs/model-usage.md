# Account-level model usage

Collection requires DB471 and explicit MODEL_USAGE_ENABLED=1 in each
participating server process with DEPLOYMENT_ENV set to staging or production.
It defaults to off for standalone deployments. It never changes allowances,
payment decisions, retries or the provider budget.

The server resolves the account and connected client from the authenticated
session. HTTP fields supplied by the caller cannot override them. The category
2000nl covers first-party requests. Pontix Reader tests have a separate service.
Audio Films keeps its server, web and extension client IDs. Unrecognized clients
fall into other. A shared dictionary job has no individual owner.

Each completed instrumented request gets one UUID. Text requests use the same
UUID as X-Translation-Id. One request may have no provider calls, including a
cache hit, or multiple calls, including failures and retries. The server writes
both levels atomically at completion. Duplicate writes cannot replace a record.
The writer times out after 1.2 seconds. A crash or failed write can leave a gap.
Monitor model_usage_write_failed. These figures are estimates for planning.

Coverage includes text translation and lookup, dictionary requests, manual
draft translation, generated entries, card assistant, Reader and caption
discussions, selection clarification, and shared dictionary jobs. Authentication
failures, rejections before instrumentation, speech, external client activity
outside this API and unrelated background processes are out of scope.

## Reading the reports

Use a trusted database session. Both views are private. Account-specific
reports must filter by a server-verified account before aggregating. A future
self-service endpoint must derive the account from the session. No access is
granted directly to a browser. No prompt, response body, email, IP address,
token value or bearer credential is stored. The account UUID is personal data.
Deleting the account cascades to its records. Each successful new insert removes
up to 100 requests older than 30 days and their attempts. Scheduled provider housekeeping
also removes up to 1000 expired requests per run even on idle systems.
Standalone installations must keep housekeeping or the retention schedule
active. Monitor overdue rows to detect scheduling failures or a backlog.

This query returns daily UTC totals by service for the last seven complete days.
For a heatmap use hour_utc directly. For weekly totals use date_trunc('week',
hour_utc). Add client or operation to the grouping to inspect individual features.

```sql
SELECT hour_utc::date AS day_utc, service,
       sum(requests) AS requests, sum(cache_hits) AS cache_hits,
       sum(attempts) AS provider_calls, sum(failures) AS failed_requests,
       sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
       sum(translation_characters) AS translation_characters,
       sum(missing_token_usage) AS calls_without_token_counts
FROM private.model_request_hours
WHERE hour_utc >= date_trunc('day',now() AT TIME ZONE 'UTC') - interval '7 days'
  AND hour_utc < date_trunc('day',now() AT TIME ZONE 'UTC')
GROUP BY 1,2 ORDER BY 1,2;
```

For cost estimates use private.model_attempt_hours by provider, model, client,
operation and hour. Apply the rate in effect at that hour. Keep input, cached
input, output, reasoning and characters separate. Check each provider's billing
definition before adding any component that might already be included. Preserve
unknown values and counts of incomplete calls. DeepL input characters are an
estimate of volume. Do not treat them as model tokens. Never join these two
views directly to count requests across multiple models.

Run db/tests/model-usage-dev.sql only on an isolated database with a synthetic
QA account. The test rolls back.
