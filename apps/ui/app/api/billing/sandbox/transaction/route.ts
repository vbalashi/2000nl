import { managedTermsEnabled } from "@/lib/legal/managedTerms";
import { hasAcceptedTerms } from "@/lib/legal/serviceTerms";
import { getAuthenticatedUserSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { createSandboxTransaction, isSandboxPlan, readSandboxTransaction, readSandboxTransactionConfig } from "@/lib/billing/sandboxTransactions";
import { readSandboxWebhookConfig, sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { readSmallJson } from "@/lib/billing/readSmallJson";
import { readSandboxWebsiteCheckoutUrl } from "@/lib/billing/sandboxWebsiteCheckout";

export const runtime = "nodejs";

const recentStarts = new Map<string, number>();
const startIntervalMs = 3000;
const maxRecentStarts = 512;

function admitStart(userId: string) {
  const now = Date.now();
  for (const [id, time] of recentStarts) {
    if (time + startIntervalMs <= now) recentStarts.delete(id);
  }
  if (recentStarts.has(userId) || recentStarts.size >= maxRecentStarts) return false;
  recentStarts.set(userId, now);
  return true;
}

export async function POST(request: Request) {
  const config = readSandboxTransactionConfig(process.env);
  if (!config) return jsonNoStore({ error: "checkout_unavailable" }, 404);

  const auth = await getAuthenticatedUserSupabase(request);
  if (auth instanceof Response) return auth;
  const body = await readSmallJson(request);
  if (!body || typeof body !== "object") return jsonNoStore({ error: "invalid_request" }, 400);

  try {
    if ("plan" in body && isSandboxPlan(body.plan) && (
      Object.keys(body).length === 1 ||
      (Object.keys(body).length === 2 && "destination" in body && body.destination === "website")
    )) {
      const website = "destination" in body ? readSandboxWebsiteCheckoutUrl(process.env) : undefined;
      if (website === null) return jsonNoStore({ error: "checkout_unavailable" }, 404);
      if (managedTermsEnabled() && !hasAcceptedTerms(auth.user.app_metadata)) return jsonNoStore({ error: "terms_required" }, 403);
      if (!admitStart(auth.user.id)) return jsonNoStore({ error: "checkout_rate_limited" }, 429);
      const service = sandboxFulfillmentEnabled(process.env) ? getPlatformServiceSupabase() : null;
      if (service && (service instanceof Response || !readSandboxWebhookConfig(process.env))) {
        return jsonNoStore({ error: "sandbox_fulfillment_unavailable" }, 503);
      }
      const transaction = website
        ? await createSandboxTransaction(config, auth.user.id, body.plan, website)
        : await createSandboxTransaction(config, auth.user.id, body.plan);
      if (service) {
        const { error } = await service.supabase.rpc("register_paddle_sandbox_attempt", {
          p_transaction: transaction.transactionId, p_user: auth.user.id,
          p_price: config.prices[body.plan], p_plan: body.plan,
        });
        if (error) return jsonNoStore({ error: "sandbox_fulfillment_unavailable" }, 503);
      }
      return jsonNoStore(transaction, 201);
    }
    if ("receipt" in body && typeof body.receipt === "string" && Object.keys(body).length === 1) {
      const result = await readSandboxTransaction(config, auth.user.id, body.receipt);
      if (!result) return jsonNoStore({ error: "invalid_receipt" }, 400);
      return jsonNoStore(result);
    }
  } catch {
    return jsonNoStore({ error: "sandbox_provider_unavailable" }, 502);
  }

  return jsonNoStore({ error: "invalid_request" }, 400);
}
