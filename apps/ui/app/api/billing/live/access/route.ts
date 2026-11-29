import { canUseNewBilling } from "@/lib/billing/billingRehearsal";
import { getAuthenticatedUserSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { readLiveBillingAccess } from "@/lib/billing/paddleLiveAccess";
import { readPaddleLiveSubscription, livePortalKey } from "@/lib/billing/paddleLivePortal";
import { liveFulfillmentEnabled } from "@/lib/billing/paddleLiveWebhook";

export async function GET(request: Request) {
  if (!liveFulfillmentEnabled(process.env)) return jsonNoStore({ error: "live_access_disabled" }, 404);
  const auth = await getAuthenticatedUserSupabase(request);
  if (auth instanceof Response) return auth;
  if (!canUseNewBilling(process.env, auth.user.id)) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  try {
    const { access, subscriptionId } = await readLiveBillingAccess(auth.supabase);
    const key = livePortalKey(process.env);
    const subscription = key && subscriptionId
      ? await readPaddleLiveSubscription(key, subscriptionId).catch(() => null)
      : null;
    return jsonNoStore({
      access,
      nextPaymentAt: subscription?.nextPaymentAt ?? null,
      cancelAt: subscription?.cancelAt ?? null,
      pastDue: subscription?.pastDue ?? false,
      actions: {
        details: Boolean(key && subscriptionId),
        payment: subscription?.paymentEditable ?? (access.active && Boolean(key && subscriptionId)),
        cancel: subscription?.canCancel ?? (access.active && !access.endsAfterCancel && Boolean(key && subscriptionId)),
      },
    });
  } catch {
    return jsonNoStore({ error: "live_access_unavailable" }, 503);
  }
}
