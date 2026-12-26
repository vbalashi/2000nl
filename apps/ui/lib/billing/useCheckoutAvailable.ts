"use client";

import { useEffect, useState } from "react";
import { useCommercialEnabled } from "@/lib/accessPolicyClient";
import { fetchBillingMode } from "./fetchBillingMode";
import { fetchLiveCatalog } from "./fetchLiveCatalog";
import { fetchSandboxCatalog } from "./fetchSandboxCatalog";

export function useCheckoutAvailable(userId: string, active: boolean) {
  const commercialEnabled = useCommercialEnabled();
  const [availableFor, setAvailableFor] = useState<string | null>(null);

  useEffect(() => {
    if (!commercialEnabled || !active || !userId) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        // Visitors can request sign-in, never an authenticated catalog or checkout.
        const guest = userId === "visitor";
        const mode = await fetchBillingMode(controller.signal, guest);
        if (!mode || controller.signal.aborted) {
          if (!controller.signal.aborted) setAvailableFor(null);
          return;
        }
        if (guest) {
          setAvailableFor(userId);
          return;
        }
        const catalog = await (mode === "live" ? fetchLiveCatalog(controller.signal) : fetchSandboxCatalog(controller.signal));
        if (!controller.signal.aborted) setAvailableFor(catalog.checkoutReady ? userId : null);
      } catch {
        if (!controller.signal.aborted) setAvailableFor(null);
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [commercialEnabled, active, userId]);

  return commercialEnabled && active && availableFor === userId;
}
