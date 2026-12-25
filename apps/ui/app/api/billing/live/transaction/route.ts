import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { canUseNewBilling } from "@/lib/billing/billingRehearsal";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";
import { hasAcceptedTerms } from "@/lib/legal/serviceTerms";
import { getAuthenticatedUserSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { cancelLiveDraft, createLiveTransaction, isLivePlan, issueLiveReceipt, readLiveRecoveryConfig, readLiveTransaction, readLiveTransactionConfig, resumeLiveTransaction } from "@/lib/billing/liveTransactions";
import { activeCheckoutWebsite, readCheckoutRoute } from "@/lib/billing/checkoutRouting";
import { randomUUID } from "node:crypto";
import { readLiveWebhookConfig } from "@/lib/billing/paddleLiveWebhook";
import { readSmallJson } from "@/lib/billing/readSmallJson";
import { readLiveBillingAccess } from "@/lib/billing/paddleLiveAccess";
import { livePortalKey, readPaddleLiveSubscription } from "@/lib/billing/paddleLivePortal";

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
  const config = readLiveRecoveryConfig(process.env);
  if (!config) return jsonNoStore({ error: "checkout_unavailable" }, 404);

  const auth = await getAuthenticatedUserSupabase(request);
  if (auth instanceof Response) return auth;
  if (!canUseNewBilling(process.env, auth.user.id)) return jsonNoStore({ error: "checkout_unavailable" }, 404);
  const body = await readSmallJson(request);
  if (!body || typeof body !== "object") return jsonNoStore({ error: "invalid_request" }, 400);

  try {
    if ("plan" in body && isLivePlan(body.plan) && Object.keys(body).length === 1) {
      if (!(await commercialPolicyEnabled())) return jsonNoStore({ error: "checkout_unavailable" }, 404);
      const checkoutConfig = readLiveTransactionConfig(process.env);
      if (!checkoutConfig) return jsonNoStore({ error: "checkout_unavailable" }, 404);
      if (!managedTermsEnabled()) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      if (!hasAcceptedTerms(auth.user.app_metadata)) return jsonNoStore({ error: "terms_required" }, 403);
      if (!admitStart(auth.user.id)) return jsonNoStore({ error: "checkout_rate_limited" }, 429);
      const service = getPlatformServiceSupabase();
      if (service instanceof Response || !readLiveWebhookConfig(process.env)) {
        return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      }
      const snapshot = await readLiveBillingAccess(auth.supabase).catch(() => null);
      if (!snapshot) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      const { access } = snapshot;
      if (access.active) return jsonNoStore({ error: "live_subscription_active" }, 409);
      // An expired paid period does not mean Paddle stopped retrying or billing.
      // Only a provider-confirmed canceled subscription permits a new purchase.
      if (snapshot.subscriptionId) {
        const key = livePortalKey(process.env);
        if (!key) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
        const subscription = await readPaddleLiveSubscription(key, snapshot.subscriptionId);
        if (subscription.status !== "canceled") return jsonNoStore({ error: "live_subscription_active" }, 409);
      }
      const route = await readCheckoutRoute(service).catch(() => null);
      if (!route) return jsonNoStore({ error: "checkout_route_unavailable" }, 503);
      const website = activeCheckoutWebsite(process.env);
      if (route === "website" && !website) return jsonNoStore({ error: "checkout_route_unavailable" }, 503);
      const claimId = randomUUID();
      const claimRoutine = process.env.DEPLOYMENT_ENV === "production"
        ? "claim_enabled_paddle_live_checkout_v2" : "claim_paddle_live_checkout_v2";
      const claim = await service.supabase.rpc(claimRoutine, {
        p_user: auth.user.id, p_claim: claimId, p_plan: body.plan, p_price: checkoutConfig.prices[body.plan],
        p_canceled_subscription: snapshot.subscriptionId,
      });
      if (claim.error || !claim.data) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      if (claim.data.status === "disabled") return jsonNoStore({ error: "checkout_unavailable" }, 404);
      if (claim.data.status === "active") return jsonNoStore({ error: "live_subscription_active" }, 409);
      if (claim.data.status === "pending") return jsonNoStore({ error: "live_checkout_pending" }, 409);
      if (claim.data.status === "resume" && typeof claim.data.transactionId === "string" && typeof claim.data.priceId === "string") {
        const resumed = await resumeLiveTransaction(config, auth.user.id, body.plan, claim.data.transactionId, claim.data.priceId, website);
        return resumed ? jsonNoStore(resumed, 200) : jsonNoStore({ error: "live_checkout_pending" }, 409);
      }
      if (claim.data.status !== "claimed") return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      // A timed-out create stays claimed: Paddle may have created a transaction.
      const transaction = await createLiveTransaction(checkoutConfig, auth.user.id, body.plan, claimId, route === "website" ? website : null);
      const { error } = await service.supabase.rpc("bind_paddle_live_checkout", {
        p_transaction: transaction.transactionId, p_user: auth.user.id, p_claim: claimId,
      });
      if (error) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      return jsonNoStore(transaction, 201);
    }
    if ("cancelPending" in body && body.cancelPending === true && Object.keys(body).length === 1) {
      const service = getPlatformServiceSupabase();
      if (service instanceof Response) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      const { data: reservation, error } = await service.supabase.rpc("read_paddle_live_checkout_reservation", { p_user: auth.user.id });
      if (error) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      if (!reservation) return jsonNoStore({ status: "none" });
      if (reservation.state === "creating") return jsonNoStore({ status: "pending" });
      if (reservation.state !== "ready" || !isLivePlan(reservation.plan) ||
          typeof reservation.transactionId !== "string" || typeof reservation.priceId !== "string") {
        return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      }
      const receipt = issueLiveReceipt(config.receiptKey, auth.user.id, reservation.transactionId, reservation.plan, reservation.priceId);
      const result = await cancelLiveDraft(config, auth.user.id, receipt);
      if (!result || result.status === "pending") return jsonNoStore({ status: "pending" });
      const released = await service.supabase.rpc("release_canceled_paddle_live_checkout", {
        p_user: auth.user.id, p_transaction: result.transactionId,
      });
      if (released.error || released.data !== true) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      return jsonNoStore({ status: "canceled" });
    }
    if ("abandon" in body && typeof body.abandon === "string" && Object.keys(body).length === 1) {
      const result = await cancelLiveDraft(config, auth.user.id, body.abandon);
      if (!result) return jsonNoStore({ error: "invalid_receipt" }, 400);
      if (result.status === "pending") return jsonNoStore({ status: "pending" });
      const service = getPlatformServiceSupabase();
      if (service instanceof Response) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      const { data, error } = await service.supabase.rpc("release_canceled_paddle_live_checkout", {
        p_user: auth.user.id, p_transaction: result.transactionId,
      });
      if (error || data !== true) return jsonNoStore({ error: "live_fulfillment_unavailable" }, 503);
      return jsonNoStore({ status: "canceled" });
    }
    if ("receipt" in body && typeof body.receipt === "string" && Object.keys(body).length === 1) {
      const result = await readLiveTransaction(config, auth.user.id, body.receipt);
      if (!result) return jsonNoStore({ error: "invalid_receipt" }, 400);
      return jsonNoStore(result);
    }
  } catch {
    return jsonNoStore({ error: "live_provider_unavailable" }, 502);
  }

  return jsonNoStore({ error: "invalid_request" }, 400);
}
