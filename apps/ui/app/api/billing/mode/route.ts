import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { billingRehearsalUser } from "@/lib/billing/billingRehearsal";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";
import { readLiveTransactionConfig } from "@/lib/billing/liveTransactions";
import { readSandboxTransactionConfig } from "@/lib/billing/sandboxTransactions";
import { readLiveWebhookConfig, liveFulfillmentEnabled } from "@/lib/billing/paddleLiveWebhook";
import { readSandboxWebhookConfig, sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { getAuthenticatedUserSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request) {
  if (!(await commercialPolicyEnabled())) return jsonNoStore({ mode: null });
  const qaUser = billingRehearsalUser(process.env);
  const sandboxMode = sandboxFulfillmentEnabled(process.env) ? "sandbox" : null;
  if (new URL(request.url).searchParams.get("guest") === "1") {
    // Match public pricing readiness. Per-account access is checked only after login.
    const live = !qaUser && managedTermsEnabled() && readLiveTransactionConfig(process.env) && readLiveWebhookConfig(process.env);
    const sandbox = sandboxMode && readSandboxTransactionConfig(process.env) && readSandboxWebhookConfig(process.env);
    return jsonNoStore({ mode: live ? "live" : sandbox ? "sandbox" : null });
  }
  if (qaUser && liveFulfillmentEnabled(process.env)) {
    const auth = await getAuthenticatedUserSupabase(request);
    if (!(auth instanceof Response) && auth.user.id === qaUser) return jsonNoStore({ mode: "live" });
  }
  return jsonNoStore({ mode: !qaUser && liveFulfillmentEnabled(process.env) ? "live" : sandboxMode });
}
