import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { billingRehearsalUser } from "@/lib/billing/billingRehearsal";
import { liveFulfillmentEnabled } from "@/lib/billing/paddleLiveWebhook";
import { sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { getAuthenticatedUserSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request) {
  if (!(await commercialPolicyEnabled())) return jsonNoStore({ mode: null });
  const qaUser = billingRehearsalUser(process.env);
  const sandboxMode = sandboxFulfillmentEnabled(process.env) ? "sandbox" : null;
  if (qaUser && liveFulfillmentEnabled(process.env)) {
    const auth = await getAuthenticatedUserSupabase(request);
    if (!(auth instanceof Response) && auth.user.id === qaUser) return jsonNoStore({ mode: "live" });
  }
  return jsonNoStore({ mode: !qaUser && liveFulfillmentEnabled(process.env) ? "live" : sandboxMode });
}
