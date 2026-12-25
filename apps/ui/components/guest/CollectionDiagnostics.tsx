"use client";

import { useEffect } from "react";
import { isCollectionMilestone } from "@/lib/diagnostics/collectionMilestones";

export function CollectionDiagnostics() {
  useEffect(() => {
    let sent = 0;
    function report(event: Event) {
      if (navigator.doNotTrack === "1" ||
          ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true)) return;
      const name: unknown = (event as CustomEvent).detail?.name;
      if (!isCollectionMilestone(name) || sent >= 32) return;
      sent++;
      void fetch("/api/diagnostics/collections", {
        method: "POST",
        mode: "same-origin",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
        headers: { "X-Collection-Milestone": name },
      }).catch(() => {});
    }
    window.addEventListener("2000nl:collection", report);
    return () => window.removeEventListener("2000nl:collection", report);
  }, []);
  return null;
}
