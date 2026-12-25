import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { canUseNewBilling } from "@/lib/billing/billingRehearsal";
import { readLiveCatalog } from "@/lib/billing/liveCatalog";
import { readLiveTransactionConfig } from "@/lib/billing/liveTransactions";
import { readLiveWebhookConfig } from "@/lib/billing/paddleLiveWebhook";
import { getAuthenticatedUserSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";

export async function GET(request: Request) {
  if (!(await commercialPolicyEnabled())) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  const catalog = readLiveCatalog(process.env);
  if (!catalog) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  const auth = await getAuthenticatedUserSupabase(request);
  if (auth instanceof Response) return auth;
  if (!canUseNewBilling(process.env, auth.user.id)) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  if (!catalog.sandbox) {
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
    try {
      const flag = await service.supabase.rpc("read_paddle_live_checkout_enabled_v1", { p_user: auth.user.id });
      if (flag.error || typeof flag.data !== "boolean") return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      if (!flag.data) return jsonNoStore({ error: "checkout_unavailable" }, 404);
    } catch {
      return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
    }
  }
  return jsonNoStore({ ...catalog, checkoutReady: Boolean(managedTermsEnabled() && readLiveTransactionConfig(process.env) && readLiveWebhookConfig(process.env)), fulfillment: true });
}
