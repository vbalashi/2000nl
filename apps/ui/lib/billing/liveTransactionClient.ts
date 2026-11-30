import { InvalidCheckoutReceipt, parseCheckoutStart, type CheckoutStart } from "./websiteCheckoutClient";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";

type Plan = "month" | "year";

async function requestTransaction(body: { plan: Plan } | { receipt: string } | { abandon: string } | { cancelPending: true }) {
  const headers = await authenticatedJsonHeaders();
  const response = await fetch("/api/billing/live/transaction", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    if (("receipt" in body || "abandon" in body) && response.status === 400 &&
        (await response.json().catch(() => null))?.error === "invalid_receipt") {
      throw new InvalidCheckoutReceipt("invalid_receipt");
    }
    throw new Error("live_transaction_unavailable");
  }
  return response.json();
}

export async function abandonLiveCheckout(receipt: string): Promise<"canceled" | "pending"> {
  const response = await requestTransaction({ abandon: receipt });
  if (response.status !== "canceled" && response.status !== "pending") throw new Error("live_transaction_unavailable");
  return response.status;
}

export async function startLiveCheckout(plan: Plan): Promise<CheckoutStart> {
  return parseCheckoutStart(await requestTransaction({ plan }));
}

export async function getLiveCheckoutStatus(receipt: string): Promise<"completed" | "canceled" | "pending"> {
  const response = await requestTransaction({ receipt });
  if (response.status !== "completed" && response.status !== "canceled" && response.status !== "pending") {
    throw new Error("live_transaction_unavailable");
  }
  return response.status;
}

export async function cancelPendingLiveCheckout(): Promise<"canceled" | "pending" | "none"> {
  const response = await requestTransaction({ cancelPending: true });
  if (response.status !== "canceled" && response.status !== "pending" && response.status !== "none") throw new Error("live_transaction_unavailable");
  return response.status;
}
