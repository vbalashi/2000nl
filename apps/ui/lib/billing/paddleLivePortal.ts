import { billingRehearsalUser } from "./billingRehearsal";
import { liveSubscriptionId } from "./paddleLiveAccess";
import { paddleLiveRequest } from "./liveTransactions";

export type PortalAction = "details" | "payment" | "cancel";

export function isPortalAction(value: unknown): value is PortalAction {
  return value === "details" || value === "payment" || value === "cancel";
}

export function livePortalKey(env: Readonly<Record<string, string | undefined>>) {
  if (billingRehearsalUser(env)) {
    const key = env.PADDLE_SANDBOX_PORTAL_API_KEY;
    return key && /^pdl_sdbx_apikey_[a-zA-Z0-9_]+$/.test(key) ? key : null;
  }
  const key = env.PADDLE_LIVE_PORTAL_API_KEY;
  return key && /^pdl_live_apikey_[a-zA-Z0-9_]+$/.test(key) ? key : null;
}

function providerDate(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

export async function readPaddleLiveSubscription(key: string, subscriptionId: string) {
  if (!liveSubscriptionId.test(subscriptionId)) throw new Error("live_subscription_invalid");
  const data = await paddleLiveRequest(key, "/subscriptions/" + subscriptionId);
  if (data?.id !== subscriptionId || typeof data.customer_id !== "string" || !/^ctm_[a-z0-9]{26}$/.test(data.customer_id)) {
    throw new Error("live_subscription_unavailable");
  }
  if (typeof data.status !== "string" || !["active", "trialing", "past_due", "paused", "canceled"].includes(data.status)) {
    throw new Error("live_subscription_unavailable");
  }
  const recurring = ["active", "trialing", "past_due"].includes(data.status);
  const scheduledCancel = data.scheduled_change?.action === "cancel";
  return {
    status: data.status as string,
    customerId: data.customer_id as string,
    nextPaymentAt: recurring && !scheduledCancel ? providerDate(data.next_billed_at) : null,
    cancelAt: scheduledCancel ? providerDate(data.scheduled_change.effective_at) : null,
    pastDue: data.status === "past_due",
    paymentEditable: recurring,
    canCancel: recurring && !scheduledCancel,
  };
}

function validatedPortalUrl(value: unknown, sandbox: boolean) {
  if (typeof value !== "string") throw new Error("live_portal_link_missing");
  const url = new URL(value);
  if (url.origin !== (sandbox ? "https://sandbox-customer-portal.paddle.com" : "https://customer-portal.paddle.com") || url.username || url.password ||
    url.hash || !/^\/cpl_[a-z0-9]{26}$/.test(url.pathname) || !url.searchParams.get("token")) {
    throw new Error("live_portal_link_invalid");
  }
  return url.href;
}

export async function createPaddleLivePortalLink(key: string, subscriptionId: string, action: PortalAction) {
  const subscription = await readPaddleLiveSubscription(key, subscriptionId);
  if ((action === "payment" && !subscription.paymentEditable) || (action === "cancel" && !subscription.canCancel)) return null;
  const data = await paddleLiveRequest(key, "/customers/" + subscription.customerId + "/portal-sessions", {
    subscription_ids: [subscriptionId],
  });
  if (data?.customer_id !== subscription.customerId) throw new Error("live_portal_customer_mismatch");
  const links = Array.isArray(data.urls?.subscriptions)
    ? data.urls.subscriptions.find((entry: { id?: string } | null) => entry?.id === subscriptionId)
    : null;
  const sandbox = key.startsWith("pdl_sdbx_apikey_");
  if (action === "details") return validatedPortalUrl(links?.view_subscription ?? data.urls?.general?.overview, sandbox);
  return validatedPortalUrl(action === "payment" ? links?.update_subscription_payment_method : links?.cancel_subscription, sandbox);
}
