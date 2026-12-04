import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const endpoint = "https://eu.i.posthog.com/i/v1/analytics/events";
const event = "2000nl_staging_analytics_smoke";

export async function sendStagingAnalyticsSmoke(env, readToken, send = fetch) {
  const { DEPLOYMENT_ENV: environment, NEXT_PUBLIC_APP_COMMIT: revision } = env;
  if (environment !== "staging" || !/^[0-9a-f]{40}$/.test(revision ?? "")) {
    throw new Error("Run this command inside a deployed 2000NL staging image");
  }

  const token = readToken().trim();
  if (!/^phc_[a-zA-Z0-9]+$/.test(token)) {
    throw new Error("Provide the EU PostHog project token on stdin");
  }

  const now = new Date();
  const timestamp = now.toISOString();
  const timePrefix = now.getTime().toString(16).padStart(12, "0");
  const smokeId = timePrefix.slice(0, 8) + "-" + timePrefix.slice(8) + "-7" + randomUUID().slice(15);
  const response = await send(endpoint, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "User-Agent": "2000nl-staging-smoke/1.0.0",
      "PostHog-Sdk-Info": "2000nl-staging-smoke/1.0.0",
      "PostHog-Request-Id": randomUUID(),
      "PostHog-Attempt": "1",
      "PostHog-Request-Timestamp": timestamp,
    },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      created_at: timestamp,
      batch: [{
        event,
        uuid: smokeId,
        distinct_id: "staging-smoke-" + smokeId,
        timestamp,
        options: { process_person_profile: false },
        properties: {
          environment,
          revision,
          smoke_id: smokeId,
          synthetic: true,
          $geoip_disable: true,
        },
      }],
    }),
  });
  if (!response.ok) {
    throw new Error("PostHog ingest returned HTTP " + response.status);
  }
  const receipt = await response.json();
  if (receipt.results?.[smokeId]?.result !== "ok") {
    throw new Error("PostHog ingest did not acknowledge the event");
  }
  return { event, smokeId, revision };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await sendStagingAnalyticsSmoke(process.env, () => readFileSync(0, "utf8"))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not send the PostHog smoke event");
    process.exitCode = 1;
  }
}
