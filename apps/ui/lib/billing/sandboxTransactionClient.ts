import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";

type Plan = "month" | "year";
type WebsiteCheckout = { receipt: string; url: string };
const websiteCheckoutKey = "dilum:sandbox-website-checkout";

export function readSavedSandboxWebsiteCheckout(): WebsiteCheckout | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(websiteCheckoutKey) ?? "null");
    if (!saved || typeof saved.receipt !== "string" || typeof saved.url !== "string" ||
      !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now()) return null;
    const url = new URL(saved.url);
    if (url.pathname !== "/checkout/" || url.username || url.password ||
      !/^txn_[a-z0-9]{26}$/.test(url.searchParams.get("_ptxn") ?? "") ||
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) return null;
    return { receipt: saved.receipt, url: url.href };
  } catch {
    return null;
  }
}

export function saveSandboxWebsiteCheckout(checkout: WebsiteCheckout) {
  sessionStorage.setItem(websiteCheckoutKey, JSON.stringify({
    ...checkout,
    expiresAt: Date.now() + 60 * 60 * 1000,
  }));
}

export function clearSandboxWebsiteCheckout() {
  sessionStorage.removeItem(websiteCheckoutKey);
}

async function requestTransaction(body: { plan: Plan; destination?: "website" } | { receipt: string }) {
  const headers = await authenticatedJsonHeaders();
  const response = await fetch("/api/billing/sandbox/transaction", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("sandbox_transaction_unavailable");
  return response.json();
}

export async function startSandboxWebsiteCheckout(plan: Plan) {
  const response = await requestTransaction({ plan, destination: "website" });
  if (typeof response.transactionId !== "string" || typeof response.receipt !== "string" ||
    typeof response.checkoutUrl !== "string") throw new Error("sandbox_transaction_unavailable");
  return { receipt: response.receipt as string, url: response.checkoutUrl as string };
}

export async function startSandboxCheckout(plan: Plan): Promise<{ transactionId: string; receipt: string }> {
  const response = await requestTransaction({ plan });
  if (typeof response.transactionId !== "string" || typeof response.receipt !== "string") {
    throw new Error("sandbox_transaction_unavailable");
  }
  return response;
}

export async function getSandboxCheckoutStatus(receipt: string): Promise<"completed" | "canceled" | "pending"> {
  const response = await requestTransaction({ receipt });
  if (response.status !== "completed" && response.status !== "canceled" && response.status !== "pending") {
    throw new Error("sandbox_transaction_unavailable");
  }
  return response.status;
}
