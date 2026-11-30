import "server-only";

import { getPlatformServiceSupabase } from "@/lib/platform/serverSupabase";

type Env = Readonly<Record<string, string | undefined>>;
export type CheckoutMode = "live" | "sandbox";

export function websiteCheckoutUrl(env: Env, mode: CheckoutMode) {
  const setting = mode === "live" ? env.PADDLE_LIVE_WEBSITE_CHECKOUT_URL : env.PADDLE_SANDBOX_WEBSITE_CHECKOUT_URL;
  if (mode === "live" && setting !== "https://dilum.io/checkout/") return null;
  if (!setting) return null;
  try {
    const url = new URL(setting);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/checkout/") return null;
    return url;
  } catch {
    return null;
  }
}

export function activeCheckoutWebsite(env: Env) {
  if (env.DEPLOYMENT_ENV === "production") return websiteCheckoutUrl(env, "live");
  if (env.DEPLOYMENT_ENV === "staging") return websiteCheckoutUrl(env, "sandbox");
  return null;
}

export async function readCheckoutRoute(service: Exclude<ReturnType<typeof getPlatformServiceSupabase>, Response>) {
  const { data, error } = await service.supabase.rpc("read_paddle_checkout_route_v1");
  if (error || (data !== "app" && data !== "website")) throw new Error("checkout_route_unavailable");
  return data as "app" | "website";
}

export function verifiedWebsiteCheckoutUrl(value: unknown, transactionId: string, website: URL | null) {
  if (!website || typeof value !== "string") throw new Error("checkout_url_unavailable");
  const url = new URL(value);
  if (url.origin !== website.origin || url.pathname !== website.pathname || url.username || url.password ||
      url.hash || url.searchParams.size !== 1 || url.searchParams.get("_ptxn") !== transactionId) {
    throw new Error("checkout_url_mismatch");
  }
  return url.href;
}
