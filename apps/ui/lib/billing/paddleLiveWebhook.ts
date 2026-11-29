import { billingRehearsalUser } from "./billingRehearsal";
import { readLivePrices } from "./liveCatalog";
import { normalizePaddleSandboxEvent } from "./paddleSandboxWebhook";

export function liveFulfillmentEnabled(env: Readonly<Record<string, string | undefined>>) {
  if (billingRehearsalUser(env)) return env.PADDLE_REHEARSAL_FULFILLMENT_ENABLED === "true";
  return env.DEPLOYMENT_ENV === "production" && env.PADDLE_LIVE_FULFILLMENT_ENABLED === "true";
}

/** Webhook intake remains independently enabled when new checkout is suspended. */
export function readLiveWebhookConfig(env: Readonly<Record<string, string | undefined>>) {
  if (!liveFulfillmentEnabled(env)) return null;
  const sandbox = Boolean(billingRehearsalUser(env));
  const secret = sandbox ? env.PADDLE_REHEARSAL_WEBHOOK_SECRET : env.PADDLE_LIVE_WEBHOOK_SECRET;
  if (sandbox && secret === env.PADDLE_SANDBOX_WEBHOOK_SECRET) return null;
  const prices = readLivePrices(env);
  return secret && /^pdl_ntfset_[A-Za-z0-9_+=\/-]{20,200}$/.test(secret) && prices
    ? { secret, prices, sandbox } : null;
}

/** The shared normalization logic never accepts simulated event IDs for live. */
export function normalizePaddleLiveEvent(value: unknown, prices: NonNullable<ReturnType<typeof readLivePrices>>, sandbox = false) {
  // The catalog may change after a subscription starts. A signed renewal may
  // therefore carry an older price. The ledger binds every paid period to the
  // exact price recorded for the authenticated buyer's original transaction.
  if (!sandbox && value && typeof value === "object" && "data" in value && value.data && typeof value.data === "object" &&
    "items" in value.data && Array.isArray(value.data.items) && value.data.items.length === 1) {
    const item = value.data.items[0];
    const price = item && typeof item === "object" && item.price && typeof item.price === "object" ? item.price.id : null;
    if (typeof price === "string" && /^pri_[a-z0-9]{26}$/.test(price)) {
      return normalizePaddleSandboxEvent(value, { month: price, year: price }, false);
    }
  }
  return normalizePaddleSandboxEvent(value, prices, false);
}

/** Ignore checkout events for the existing Sandbox catalog. Other lifecycle
 * facts cannot grant access without a paid attempt bound to this ledger. */
export function isRehearsalEvent(value: unknown, prices: NonNullable<ReturnType<typeof readLivePrices>>) {
  if (!value || typeof value !== "object" || !("event_type" in value)) return true;
  if (value.event_type !== "transaction.completed" && value.event_type !== "subscription.created") return true;
  if (!("data" in value) || !value.data || typeof value.data !== "object" ||
      !("items" in value.data) || !Array.isArray(value.data.items)) return true;
  return value.data.items.some(item => item?.price?.id === prices.month || item?.price?.id === prices.year);
}
