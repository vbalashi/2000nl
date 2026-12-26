import "server-only";
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { serverSupabaseConfig } from "@/lib/runtime/publicConfig";

const endpoint = "https://eu.i.posthog.com/i/v1/analytics/events";
const library = "2000nl-product-analytics/1.0.0";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const eventNames = new Set(["signup_completed", "first_word_saved", "training_started", "training_completed"]);
const families = new Set(["meaning", "idiom", "translation"]);

type Event = {
  id: string;
  event_name: string;
  user_id: string;
  occurred_at: string;
  training_family: string | null;
  attempts: number;
};

type Config = {
  environment: "staging" | "production";
  stagingUserIds: string[] | null;
  projectToken: string;
  distinctIdSecret: string;
};

type QueueClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

export function readProductAnalyticsConfig(env: Record<string, string | undefined>): Config | null {
  const environment = env.DEPLOYMENT_ENV;
  const projectToken = env.PRODUCT_ANALYTICS_POSTHOG_PROJECT_TOKEN?.trim();
  const distinctIdSecret = env.PRODUCT_ANALYTICS_DISTINCT_ID_SECRET;
  if (env.PRODUCT_ANALYTICS_ENABLED !== "true" || (environment !== "staging" && environment !== "production")
    || !projectToken || !/^phc_[a-zA-Z0-9]+$/.test(projectToken)
    || !distinctIdSecret || Buffer.byteLength(distinctIdSecret.trim()) < 32) {
    return null;
  }
  const rawStagingUserIds = env.PRODUCT_ANALYTICS_STAGING_USER_IDS?.trim();
  const stagingUserIds = rawStagingUserIds
    ? [...new Set(rawStagingUserIds.split(",").map(value => value.trim().toLowerCase()))]
    : null;
  if (environment === "staging"
    ? !stagingUserIds || stagingUserIds.length > 100 || stagingUserIds.some(id => !uuid.test(id))
    : stagingUserIds !== null) {
    return null;
  }
  return { environment, stagingUserIds, projectToken, distinctIdSecret };
}

function isEvent(value: unknown): value is Event {
  if (typeof value !== "object" || value === null) return false;
  const event = value as Partial<Event>;
  return typeof event.id === "string" && uuid.test(event.id)
    && typeof event.user_id === "string" && uuid.test(event.user_id)
    && typeof event.event_name === "string" && eventNames.has(event.event_name)
    && typeof event.occurred_at === "string" && Number.isFinite(Date.parse(event.occurred_at))
    && (event.event_name.startsWith("training_")
      ? typeof event.training_family === "string" && families.has(event.training_family)
      : event.training_family === null)
    && typeof event.attempts === "number" && Number.isInteger(event.attempts)
    && event.attempts >= 1 && event.attempts <= 6;
}

function analyticsEventId(id: string, occurredAt: Date) {
  // The queued UUID supplies stable random bits. Use the original event time
  // as the UUIDv7 prefix so retries keep the event UUID and its ordering.
  const millis = occurredAt.getTime().toString(16).padStart(12, "0");
  return millis.slice(0, 8) + "-" + millis.slice(8) + "-7" + id.slice(15);
}

function retryAfterSeconds(header: string | null): number {
  if (!header) return 0;
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return Number.isFinite(seconds) ? Math.min(86400, Math.max(0, seconds)) : 0;
}

type DeliveryResult = { id: string; outcome: "accepted" | "dropped" | "retry"; retryAfter: number };

async function sendEvent(config: Config, event: Event, send: typeof fetch): Promise<DeliveryResult> {
  const occurredAt = new Date(event.occurred_at);
  const distinctId = createHmac("sha256", config.distinctIdSecret)
    .update(config.environment + ":" + event.user_id)
    .digest("hex");

  return deliverAnalytics(config, event, event.event_name, distinctId, occurredAt,
    event.training_family ? { training_family: event.training_family } : {}, send);
}

export async function deliverAnalytics(
  config: Config, event: Pick<Event, "id" | "attempts">, name: string, distinctId: string,
  occurredAt: Date, properties: Record<string, string | number>, send: typeof fetch,
): Promise<DeliveryResult> {
  const retry: DeliveryResult = { id: event.id, outcome: "retry", retryAfter: 0 };
  const failed: DeliveryResult = { ...retry, outcome: "dropped" };
  const eventId = analyticsEventId(event.id, occurredAt);
  const timestamp = new Date().toISOString();
  try {
    const response = await send(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + config.projectToken,
        "Content-Type": "application/json",
        "User-Agent": library,
        "PostHog-Sdk-Info": library,
        "PostHog-Request-Id": event.id,
        "PostHog-Attempt": String(event.attempts),
        "PostHog-Request-Timestamp": timestamp,
      },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        created_at: timestamp,
        batch: [{
          event: name,
          uuid: eventId,
          distinct_id: distinctId,
          timestamp: occurredAt.toISOString(),
          options: { process_person_profile: false, disable_skew_correction: true },
          properties: {
            environment: config.environment,
            ...(config.environment === "staging" ? { synthetic: true } : {}),
            ...properties,
            $geoip_disable: true,
          },
        }],
      }),
    });
    if (!response.ok) {
      return [404, 408, 429, 500, 502, 503, 504].includes(response.status)
        ? { ...retry, retryAfter: retryAfterSeconds(response.headers.get("Retry-After")) }
        : failed;
    }
    const receipt = await response.json();
    const result = receipt.results?.[eventId]?.result;
    if (result === "drop") return failed;
    if (typeof result === "string" && result !== "retry") return { ...retry, outcome: "accepted" };
    return retry;
  } catch {
    return retry;
  }
}

export async function runProductAnalyticsPass(config: Config, db: QueueClient, send: typeof fetch = fetch) {
  const { data: claim, error: claimError } = await db.rpc("claim_product_analytics_events_v1", {
    p_environment: config.environment,
    p_staging_user_ids: config.stagingUserIds,
  });
  if (claimError) throw new Error("Analytics queue claim failed");
  if (claim === null) return { accepted: 0, dropped: 0, retry: 0 };
  if (typeof claim !== "string" || !uuid.test(claim)) throw new Error("Invalid analytics queue claim");

  // Authorization is rechecked after the claim and immediately before sending.
  const { data: events, error: prepareError } = await db.rpc("prepare_product_analytics_delivery_v1", { p_claim: claim });
  if (prepareError || !Array.isArray(events) || events.length > 20 || !events.every(isEvent)) {
    throw new Error("Analytics queue preparation failed");
  }
  const authorized = events.filter(event => !config.stagingUserIds || config.stagingUserIds.includes(event.user_id));
  const results = await Promise.all(authorized.map(event => sendEvent(config, event, send)));
  const accepted = results.filter(result => result.outcome === "accepted").map(result => result.id);
  const dropped = results.filter(result => result.outcome === "dropped").map(result => result.id);
  const { error: settleError } = await db.rpc("settle_product_analytics_events_v1", {
    p_claim: claim,
    p_accepted: accepted,
    p_dropped: dropped,
    p_retry_after_seconds: Math.max(0, ...results.map(result => result.retryAfter)),
  });
  if (settleError) throw new Error("Analytics queue settlement failed");
  return { accepted: accepted.length, dropped: dropped.length, retry: events.length - accepted.length - dropped.length };
}

export function createProductAnalyticsQueueClient() {
  const { url } = serverSupabaseConfig();
  const serviceKey = process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null;

  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.any([AbortSignal.timeout(7000), ...(init?.signal ? [init.signal] : [])]),
      }),
    },
  });
}

const analyticsRuntime = globalThis as typeof globalThis & { productAnalyticsWorkerStarted?: boolean };

export function startProductAnalyticsWorker() {
  const config = readProductAnalyticsConfig(process.env);
  if (!config || analyticsRuntime.productAnalyticsWorkerStarted) return;
  const db = createProductAnalyticsQueueClient();
  if (!db) return;
  analyticsRuntime.productAnalyticsWorkerStarted = true;
  let lastWarning = 0;
  const poll = async () => {
    try {
      const result = await runProductAnalyticsPass(config, db);
      if (result.dropped > 0 || result.retry > 0) throw new Error("Product analytics events not acknowledged");
    } catch {
      if (Date.now() - lastWarning > 300_000) {
        console.warn("Product analytics delivery pass failed");
        lastWarning = Date.now();
      }
    } finally {
      setTimeout(poll, 30_000).unref();
    }
  };
  setTimeout(poll, 1000).unref();
}
