import { canUseNewBilling } from "@/lib/billing/billingRehearsal";
import { readLiveCatalog } from "@/lib/billing/liveCatalog";
import { readLiveTransactionConfig } from "@/lib/billing/liveTransactions";
import { readLiveWebhookConfig } from "@/lib/billing/paddleLiveWebhook";
import { getAuthenticatedUserSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";

export async function GET(request: Request) {
  const catalog = readLiveCatalog(process.env);
  if (!catalog) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  const auth = await getAuthenticatedUserSupabase(request);
  if (auth instanceof Response) return auth;
  if (!canUseNewBilling(process.env, auth.user.id)) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  return jsonNoStore({ ...catalog, checkoutReady: Boolean(managedTermsEnabled() && readLiveTransactionConfig(process.env) && readLiveWebhookConfig(process.env)), fulfillment: true });
}
