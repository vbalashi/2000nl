"use client";

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { GuestAction, JourneySignal } from "./journey";

function allowed() {
  return navigator.doNotTrack !== "1" &&
    !("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true);
}

function landingSource() {
  try {
    return new URL(document.referrer).origin === "https://2000nl.app" ? "landing" : "other";
  } catch { return "other"; }
}

export function createJourney(ticket?: string) {
  let remaining = 128;
  function report(signal: JourneySignal) {
    if (!ticket || !remaining || !allowed()) return;
    const value = "action" in signal ? signal.action : "audience" in signal ? signal.audience :
      "source" in signal ? signal.source : undefined;
    const guest = signal.event.startsWith("guest_") || value === "guest";
    remaining--;
    try {
      void fetch("/api/analytics/journey", {
        method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
        referrerPolicy: "no-referrer", credentials: guest ? "same-origin" : "omit",
        keepalive: true,
        headers: {
          "X-Journey-Ticket": ticket,
          "X-Journey-Event": value ? signal.event + ":" + value : signal.event,
        },
      }).catch(() => {});
    } catch { /* Optional reporting must not prevent navigation. */ }
  }
  return {
    enabled: Boolean(ticket),
    report,
    click: (action: GuestAction) => report({ event: "guest_action", action }),
    attach(headers: Headers) {
      if (ticket && allowed()) headers.set("X-Journey-Ticket", ticket);
    },
  };
}

const JourneyContext = createContext(createJourney());
export function useJourney() {
  return useContext(JourneyContext);
}

export function JourneyProvider({ ticket, children }: { ticket?: string; children: ReactNode }) {
  const journey = useMemo(() => createJourney(ticket), [ticket]);
  const reported = useRef<string>();
  useEffect(() => {
    if (!ticket || reported.current === ticket) return;
    reported.current = ticket;
    journey.report({ event: "app_opened", source: landingSource() });
  }, [ticket, journey]);
  return <JourneyContext.Provider value={journey}>{children}</JourneyContext.Provider>;
}
