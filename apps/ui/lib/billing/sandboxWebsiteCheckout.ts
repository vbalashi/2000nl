import "server-only";

export function readSandboxWebsiteCheckoutUrl(env: Readonly<Record<string, string | undefined>>) {
  const local = env.NODE_ENV === "development" && !env.DEPLOYMENT_ENV;
  if ((!local && env.DEPLOYMENT_ENV !== "staging") || !env.PADDLE_SANDBOX_WEBSITE_CHECKOUT_URL) return null;
  try {
    const url = new URL(env.PADDLE_SANDBOX_WEBSITE_CHECKOUT_URL);
    const loopback = local && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if ((!loopback && url.protocol !== "https:") || !["http:", "https:"].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/checkout/") return null;
    return url;
  } catch {
    return null;
  }
}
