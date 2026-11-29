import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import type { LiveCatalog } from "./liveCatalog";

export async function fetchLiveCatalog(signal: AbortSignal): Promise<LiveCatalog & { checkoutReady: boolean; fulfillment: boolean }> {
  const headers = await authenticatedJsonHeaders();
  const response = await fetch("/api/billing/live", { headers, signal, cache: "no-store" });
  if (!response.ok) throw new Error("checkout_unavailable");
  return response.json();
}
