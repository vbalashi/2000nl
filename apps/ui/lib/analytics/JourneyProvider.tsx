"use client";

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { entryReporter } from "./entryVitals";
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
    const value = signal.event === "app_web_vital"
      ? [signal.metric, signal.viewport, signal.units].join(":")
      : "action" in signal ? signal.action : "audience" in signal ? signal.audience :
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

// Web Vitals describe a document, not a React screen. Keep the original
// entry ticket across soft navigations and never register a second reporter.
let observedDocument: Document | undefined;

async function measureEntry(journey: ReturnType<typeof createJourney>) {
  if (observedDocument === document || !allowed() || !window.PerformanceObserver) return;
  const navigation = performance.getEntriesByType("navigation")[0];
  if (!navigation || new URL(navigation.name).pathname !== location.pathname) return;
  observedDocument = document;
  const report = entryReporter(window.innerWidth < 768 ? "narrow" : "wide", journey.report);
  const { onLCP, onINP, onCLS, onFCP, onTTFB } = await import("web-vitals");
  if (!allowed()) return;
  onLCP(report);
  // An interaction can still be queued for idle processing when the user
  // leaves. Read the last estimate after the library's capture listeners.
  // Never retain event entries, DOM elements or interaction targets.
  let interaction: number | undefined;
  onINP(({ value, navigationType }) => {
    if (navigationType !== "back-forward-cache") interaction = value;
  }, { reportAllChanges: true });
  function flushInteraction() {
    if (document.visibilityState !== "hidden" || interaction === undefined) return;
    document.removeEventListener("visibilitychange", flushInteraction);
    report({ name: "INP", value: interaction });
  }
  document.addEventListener("visibilitychange", flushInteraction);
  onCLS(report);
  onFCP(report);
  onTTFB(report);
}

export function JourneyProvider({ ticket, children }: { ticket?: string; children: ReactNode }) {
  const journey = useMemo(() => createJourney(ticket), [ticket]);
  const reported = useRef<string>();
  useEffect(() => {
    if (!ticket || reported.current === ticket) return;
    reported.current = ticket;
    journey.report({ event: "app_opened", source: landingSource() });
    void measureEntry(journey).catch(() => { /* An optional observer must never block the UI. */ });
  }, [ticket, journey]);
  return <JourneyContext.Provider value={journey}>{children}</JourneyContext.Provider>;
}
