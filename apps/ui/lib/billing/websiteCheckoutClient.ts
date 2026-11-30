export type CheckoutStart = { transactionId: string; receipt: string; url?: string };
export type WebsiteCheckout = CheckoutStart & { url: string; mode: "live" | "sandbox" };

export class InvalidCheckoutReceipt extends Error {}

const key = "2000nl:website-checkout";

export function parseCheckoutStart(value: CheckoutStart): CheckoutStart {
  if (typeof value?.transactionId !== "string" || typeof value?.receipt !== "string") {
    throw new Error("checkout_unavailable");
  }
  if (value.url !== undefined) {
    const url = new URL(value.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash ||
        url.pathname !== "/checkout/" || url.searchParams.size !== 1 ||
        url.searchParams.get("_ptxn") !== value.transactionId) {
      throw new Error("checkout_url_mismatch");
    }
  }
  return value;
}

export function saveWebsiteCheckout(value: WebsiteCheckout) {
  sessionStorage.setItem(key, JSON.stringify(value));
}

export function readWebsiteCheckout(): WebsiteCheckout | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    parseCheckoutStart(value);
    if (!value.url || (value.mode !== "live" && value.mode !== "sandbox")) return null;
    return value;
  } catch {
    return null;
  }
}

export function clearWebsiteCheckout() {
  sessionStorage.removeItem(key);
}
