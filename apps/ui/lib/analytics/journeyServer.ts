import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { appVersionInfo } from "@/lib/appVersion";
import { cookieName } from "@/lib/guest/trial";
import { deliverAnalytics, readProductAnalyticsConfig } from "./productAnalyticsServer";
import { parseJourneySignal } from "./journey";

function settings() {
  if (process.env.APP_JOURNEY_ANALYTICS_ENABLED !== "true") return null;
  const config = readProductAnalyticsConfig(process.env);
  return config?.environment === "production" ? config : null;
}

function mac(secret: string, value: string) {
  return createHmac("sha256", secret).update("app-journey:v1:" + value).digest("hex");
}

// Per-render proof for the bounded, public reporting endpoint. No account data.
// Neither this ticket nor the existing trial cookie is passed to the provider.
export function journeyTicket(entry: "home" | "collection") {
  const config = settings();
  if (!config) return;
  const payload = entry + "." + Date.now() + "." + randomUUID();
  return payload + "." + mac(config.distinctIdSecret, "ticket:" + payload);
}

let windowStart = 0;
const counts = new Map<string, number>();
let total = 0;
let active = 0;
let warnAfter = 0;

function admit(key: string) {
  if (windowStart + 60_000 <= Date.now()) {
    counts.clear();
    total = 0;
    windowStart = Date.now();
  }
  const count = counts.get(key) ?? 0;
  if (active >= 16 || total >= 1200 || count >= 120) return false;
  counts.set(key, count + 1);
  total++;
  return true;
}

type Accepted = { completed: number; allowance?: { remaining: number } | null };

// Only the training route passes a result, after a successful guest_trial write.
export function queueJourney(request: NextRequest, accepted?: Accepted) {
  try {
    const config = settings();
    if (!config) return;
    const h = request.headers;
    if (h.get("sec-fetch-site") !== "same-origin" || h.get("dnt") === "1" ||
        h.get("sec-gpc") === "1" || h.has("authorization")) return;
    const ticket = h.get("x-journey-ticket");
    if (!ticket || !/^(home|collection)\.\d{13}\.[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(ticket)) return;
    const [entry, issued, nonce, signature] = ticket.split(".");
    const age = Date.now() - Number(issued);
    const secret = config.distinctIdSecret;
    if (age < -60_000 || age > 86_400_000 || !timingSafeEqual(Buffer.from(signature),
      Buffer.from(mac(secret, "ticket:" + ticket.slice(0, -65))))) return;
    const properties: Record<string, string | number> = { entry };
    let event: string;
    let guest: boolean;
    if (accepted) {
      if (!Number.isSafeInteger(accepted.completed) || accepted.completed < 1) return;
      event = "guest_card_accepted";
      guest = true;
      properties.step = Math.min(accepted.completed, 101);
      if (accepted.allowance?.remaining === 0) properties.reached_limit = "yes";
    } else {
      const signal = parseJourneySignal(h.get("x-journey-event") ?? "");
      if (!signal) return;
      event = signal.event;
      guest = event.startsWith("guest_") || ("audience" in signal && signal.audience === "guest");
      if (signal.event === "app_web_vital") {
        properties.metric = signal.metric;
        properties.viewport = signal.viewport;
        properties.value = signal.metric === "CLS" ? signal.units / 1000 : signal.units;
        properties.app_version = appVersionInfo().version;
      }
      if ("action" in signal) properties.action = signal.action;
      if ("source" in signal) properties.source = signal.source;
      if ("audience" in signal) properties.audience = signal.audience;
    }
    const token = guest ? request.cookies.get(cookieName)?.value : undefined;
    if (guest && (entry !== "collection" || !token || !/^[0-9a-f]{64}$/.test(token))) return;
    const distinct = mac(secret, guest ? "guest:" + token : "view:" + nonce);
    if (!admit(nonce)) return;
    const occurred = new Date();
    const receipt = { id: randomUUID(), attempts: 1 };
    after(async () => {
      if (active >= 16) return;
      active++;
      try {
        const result = await deliverAnalytics(config, receipt, event, distinct, occurred, properties, fetch);
        if (result.outcome !== "accepted" && Date.now() > warnAfter) {
          warnAfter = Date.now() + 300_000;
          console.warn("App journey event not acknowledged");
        }
      } finally { active--; }
    });
  } catch { /* Optional reporting must not change a practice receipt. */ }
}
