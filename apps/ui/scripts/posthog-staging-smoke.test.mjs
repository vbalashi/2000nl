import assert from "node:assert/strict";
import { test } from "node:test";
import { sendStagingAnalyticsSmoke } from "./posthog-staging-smoke.mjs";

const env = { DEPLOYMENT_ENV: "staging", NEXT_PUBLIC_APP_COMMIT: "a".repeat(40) };
const readToken = () => "phc_example";

test("the smoke sends only synthetic data and checks the ingest acknowledgment", async () => {
  let payload;
  const receipt = await sendStagingAnalyticsSmoke(env, readToken, async (url, request) => {
    assert.equal(url, "https://eu.i.posthog.com/i/v1/analytics/events");
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.Authorization, "Bearer " + readToken());
    payload = JSON.parse(request.body);
    return Response.json({ results: { [payload.batch[0].uuid]: { result: "ok" } } });
  });
  assert.match(receipt.smokeId, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(payload.batch, [{
    event: receipt.event,
    uuid: receipt.smokeId,
    distinct_id: "staging-smoke-" + receipt.smokeId,
    timestamp: payload.created_at,
    options: { process_person_profile: false },
    properties: {
      environment: "staging",
      revision: env.NEXT_PUBLIC_APP_COMMIT,
      smoke_id: receipt.smokeId,
      synthetic: true,
      $geoip_disable: true,
    },
  }]);
});

test("production is rejected before the project token is read", async () => {
  await assert.rejects(sendStagingAnalyticsSmoke({ ...env, DEPLOYMENT_ENV: "production" }, () => {
    assert.fail("Production must not read the token");
  }), /deployed 2000NL staging image/);
});

test("a missing ingest acknowledgment fails the check", async () => {
  await assert.rejects(
    sendStagingAnalyticsSmoke(env, readToken, async () => Response.json({ status: 0 })),
    /did not acknowledge/,
  );
});
