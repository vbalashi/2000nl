import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";

export type BillingMode = "live" | "sandbox";
export async function fetchBillingMode(signal: AbortSignal, guest = false): Promise<BillingMode | null> {
  const response = guest
    ? await fetch("/api/billing/mode?guest=1", { credentials: "omit", signal, cache: "no-store" })
    : await fetch("/api/billing/mode", { headers: await authenticatedJsonHeaders().catch(() => undefined), signal, cache: "no-store" });
  if (!response.ok) return null;
  const data = await response.json();
  return data?.mode === "live" || data?.mode === "sandbox" ? data.mode : null;
}
