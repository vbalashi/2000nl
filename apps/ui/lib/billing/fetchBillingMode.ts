import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";

export type BillingMode = "live" | "sandbox";
export async function fetchBillingMode(signal: AbortSignal): Promise<BillingMode | null> {
  const response = await fetch("/api/billing/mode", { headers: await authenticatedJsonHeaders().catch(() => undefined), signal, cache: "no-store" });
  if (!response.ok) return null;
  const data = await response.json();
  return data?.mode === "live" || data?.mode === "sandbox" ? data.mode : null;
}
