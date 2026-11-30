import { verifiedWebsiteCheckoutUrl } from "./checkoutRouting";
import { billingRehearsalUser } from "./billingRehearsal";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readLiveCatalog, type LiveCatalog } from "./liveCatalog";

const transactionIdPattern = /^txn_[a-z0-9]{26}$/;
const receiptLifetimeSeconds = 3600;
const priceIdPattern = /^pri_[a-z0-9]{26}$/;

export type LivePlan = keyof LiveCatalog["prices"];
type RecoveryConfig = { apiKey: string; receiptKey: string };
type ServerConfig = RecoveryConfig & { prices: LiveCatalog["prices"] };
type Receipt = { transactionId: string; plan: LivePlan; priceId: string; expiresAt: number };

export function readLiveTransactionConfig(env: Readonly<Record<string, string | undefined>>): ServerConfig | null {
  const catalog = readLiveCatalog(env);
  const recovery = readLiveRecoveryConfig(env);
  return catalog && recovery ? { ...recovery, prices: catalog.prices } : null;
}

export function readLiveRecoveryConfig(env: Readonly<Record<string, string | undefined>>): RecoveryConfig | null {
  const rehearsal = billingRehearsalUser(env);
  const apiKey = rehearsal ? env.PADDLE_SANDBOX_API_KEY : env.PADDLE_LIVE_API_KEY;
  const receiptKey = rehearsal ? env.PADDLE_REHEARSAL_RECEIPT_KEY : env.PADDLE_LIVE_RECEIPT_KEY;
  const keyPattern = rehearsal ? /^pdl_sdbx_apikey_[a-zA-Z0-9_]+$/ : /^pdl_live_apikey_[a-zA-Z0-9_]+$/;
  if ((!rehearsal && env.DEPLOYMENT_ENV !== "production") || !apiKey || !keyPattern.test(apiKey) ||
    !receiptKey || !/^[a-f0-9]{64}$/.test(receiptKey)) return null;
  return { apiKey, receiptKey };
}

export function isLivePlan(value: unknown): value is LivePlan {
  return value === "month" || value === "year";
}

function receiptSignature(key: string, userId: string, payload: string) {
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(JSON.stringify(["paddle-live-checkout-v1", userId, payload]))
    .digest();
}

function issueReceipt(key: string, userId: string, result: Receipt) {
  const payload = Buffer.from(JSON.stringify(result)).toString("base64url");
  return payload + "." + receiptSignature(key, userId, payload).toString("base64url");
}

export function issueLiveReceipt(key: string, userId: string, transactionId: string, plan: LivePlan, priceId: string) {
  if (!transactionIdPattern.test(transactionId) || !priceIdPattern.test(priceId)) throw new Error("live_transaction_invalid");
  return issueReceipt(key, userId, { transactionId, plan, priceId, expiresAt: Math.floor(Date.now() / 1000) + receiptLifetimeSeconds });
}

function verifyReceipt(key: string, userId: string, receipt: string): Receipt | null {
  const match = /^([a-zA-Z0-9_-]{1,240})\.([a-zA-Z0-9_-]{43})$/.exec(receipt);
  if (!match) return null;
  const [, payload, signature] = match;
  const supplied = Buffer.from(signature, "base64url");
  if (supplied.length !== 32 || !timingSafeEqual(supplied, receiptSignature(key, userId, payload))) return null;
  try {
    const { transactionId, plan, priceId, expiresAt } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof transactionId !== "string" || !transactionIdPattern.test(transactionId) || !isLivePlan(plan) || typeof priceId !== "string" || !priceIdPattern.test(priceId) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return null;
    return { transactionId, plan, priceId, expiresAt };
  } catch {
    return null;
  }
}

export async function paddleLiveRequest(apiKey: string, path: string, body?: object, method?: "PATCH") {
  const origin = apiKey.startsWith("pdl_sdbx_apikey_") ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
  const response = await fetch(origin + path, {
    method: method ?? (body ? "POST" : "GET"),
    headers: {
      Authorization: "Bearer " + apiKey,
      "Paddle-Version": "1",
      Accept: "application/json",
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("live_provider_request_failed");
  return (await response.json()).data;
}

export async function cancelLiveDraft(config: RecoveryConfig, userId: string, receipt: string) {
  const binding = verifyReceipt(config.receiptKey, userId, receipt);
  if (!binding) return null;
  const current = await paddleLiveRequest(config.apiKey, "/transactions/" + binding.transactionId);
  if (current?.id !== binding.transactionId || current.collection_mode !== "automatic" ||
      !Array.isArray(current.items) || current.items.length !== 1 ||
      current.items[0]?.price?.id !== binding.priceId || current.items[0]?.quantity !== 1) {
    throw new Error("live_transaction_mismatch");
  }
  if (current.status === "canceled") return { transactionId: binding.transactionId, status: "canceled" as const };
  if (current.status !== "draft" && current.status !== "ready") return { transactionId: binding.transactionId, status: "pending" as const };
  const canceled = await paddleLiveRequest(config.apiKey, "/transactions/" + binding.transactionId, { status: "canceled" }, "PATCH");
  if (canceled?.id !== binding.transactionId || canceled.status !== "canceled") throw new Error("live_cancel_unconfirmed");
  return { transactionId: binding.transactionId, status: "canceled" as const };
}

export async function createLiveTransaction(config: ServerConfig, userId: string, plan: LivePlan, claimId: string, website: URL | null = null) {
  const result = await paddleLiveRequest(config.apiKey, "/transactions", {
    items: [{ price_id: config.prices[plan], quantity: 1 }],
    collection_mode: "automatic",
    custom_data: { checkout_claim: claimId, ...(website && { checkout_route: "website" }) },
    ...(website && { checkout: { url: website.href } }),
  });
  if (typeof result?.id !== "string" || !transactionIdPattern.test(result.id) ||
    (result.status !== "draft" && result.status !== "ready")) {
    throw new Error("live_transaction_unavailable");
  }
  return {
    transactionId: result.id as string,
    ...(website && { url: verifiedWebsiteCheckoutUrl(result.checkout?.url, result.id, website) }),
    receipt: issueLiveReceipt(config.receiptKey, userId, result.id, plan, config.prices[plan]),
  };
}

export async function resumeLiveTransaction(config: RecoveryConfig, userId: string, plan: LivePlan, transactionId: string, priceId: string, website: URL | null = null) {
  if (!transactionIdPattern.test(transactionId) || !priceIdPattern.test(priceId)) throw new Error("live_transaction_invalid");
  const result = await paddleLiveRequest(config.apiKey, "/transactions/" + transactionId);
  if (result?.id !== transactionId || result.collection_mode !== "automatic" ||
      !Array.isArray(result.items) || result.items.length !== 1 ||
      result.items[0]?.price?.id !== priceId || result.items[0]?.quantity !== 1) {
    throw new Error("live_transaction_mismatch");
  }
  if (result.status !== "draft" && result.status !== "ready") return null;
  const url = result.custom_data?.checkout_route === "website"
    ? verifiedWebsiteCheckoutUrl(result.checkout?.url, transactionId, website) : undefined;
  return { transactionId, receipt: issueLiveReceipt(config.receiptKey, userId, transactionId, plan, priceId), ...(url && { url }) };
}

export async function readLiveTransaction(config: RecoveryConfig, userId: string, receipt: string) {
  const binding = verifyReceipt(config.receiptKey, userId, receipt);
  if (!binding) return null;
  const result = await paddleLiveRequest(config.apiKey, "/transactions/" + binding.transactionId);
  if (result?.id !== binding.transactionId || result.collection_mode !== "automatic" ||
    !Array.isArray(result.items) || result.items.length !== 1 ||
    result.items[0]?.price?.id !== binding.priceId || result.items[0]?.quantity !== 1) {
    throw new Error("live_transaction_mismatch");
  }
  return { status: result.status === "completed" ? "completed" : result.status === "canceled" ? "canceled" : "pending" };
}
