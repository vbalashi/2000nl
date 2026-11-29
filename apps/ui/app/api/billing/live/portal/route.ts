import { canUseNewBilling } from "@/lib/billing/billingRehearsal";
import { getAuthenticatedUserSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { readLiveBillingAccess } from "@/lib/billing/paddleLiveAccess";
import { createPaddleLivePortalLink, isPortalAction, livePortalKey } from "@/lib/billing/paddleLivePortal";
import { liveFulfillmentEnabled } from "@/lib/billing/paddleLiveWebhook";

export async function POST(request: Request) {
  const key = livePortalKey(process.env);
  if (!liveFulfillmentEnabled(process.env) || !key) return jsonNoStore({ error: "live_portal_disabled" }, 404);
  const auth = await getAuthenticatedUserSupabase(request);
  if (auth instanceof Response) return auth;
  if (!canUseNewBilling(process.env, auth.user.id)) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  const body = await request.json().catch(() => null);
  if (!isPortalAction(body?.action)) return jsonNoStore({ error: "invalid_portal_action" }, 400);
  try {
    const { subscriptionId } = await readLiveBillingAccess(auth.supabase);
    if (!subscriptionId) return jsonNoStore({ error: "live_subscription_unavailable" }, 404);
    const url = await createPaddleLivePortalLink(key, subscriptionId, body.action);
    if (!url) return jsonNoStore({ error: "live_portal_action_unavailable" }, 409);
    const response = jsonNoStore({ url });
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    return jsonNoStore({ error: "live_portal_unavailable" }, 503);
  }
}
