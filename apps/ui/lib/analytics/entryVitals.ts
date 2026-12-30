// Fixed schema shared with the first-party ingestion endpoint. Do not send
// metric.entries, navigation targets, DOM selectors or the browser metric ID.
const metrics = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
type Metric = typeof metrics[number];
type Viewport = "narrow" | "wide";

export type EntryVital = {
  event: "app_web_vital";
  metric: Metric;
  viewport: Viewport;
  units: number;
};

function isMetric(name: string): name is Metric {
  return metrics.some(metric => name === metric);
}

// Transport integer milliseconds, except layout shift in thousandths.
function valid(metric: Metric, units: number) {
  return Number.isSafeInteger(units) && units >= 0 && units <= (metric === "CLS" ? 10000 : 300000);
}

export function parseEntryVital(raw: string): EntryVital | undefined {
  const match = /^app_web_vital:([A-Z]+):(narrow|wide):(0|[1-9]\d{0,5})$/.exec(raw);
  if (!match) return;
  const [, metric, viewport, count] = match;
  const units = Number(count);
  if (!isMetric(metric) || (viewport !== "narrow" && viewport !== "wide") || !valid(metric, units)) return;
  return { event: "app_web_vital", metric, viewport, units };
}

export function entryReporter(viewport: Viewport, send: (signal: EntryVital) => void) {
  const seen = new Set<Metric>();
  return ({ name, value, navigationType }: { name: string; value: number; navigationType?: string }) => {
    if (!isMetric(name) || seen.has(name) || navigationType === "back-forward-cache" || value < 0) return;
    const units = Math.round(name === "CLS" ? value * 1000 : value);
    if (!valid(name, units)) return;
    seen.add(name);
    send({ event: "app_web_vital", metric: name, viewport, units });
  };
}
