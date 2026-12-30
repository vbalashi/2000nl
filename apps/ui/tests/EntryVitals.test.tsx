import React from "react";
import { render, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { JourneyProvider } from "@/lib/analytics/JourneyProvider";
import { entryReporter } from "@/lib/analytics/entryVitals";

const { observe, interaction } = vi.hoisted(() => ({ observe: vi.fn(), interaction: vi.fn() }));
vi.mock("web-vitals", () => ({
  onLCP: observe, onCLS: observe, onINP: interaction, onFCP: observe, onTTFB: observe,
}));

test("keeps only the first valid measurement per metric, without browser detail", () => {
  const send = vi.fn();
  const report = entryReporter("narrow", send);
  report({ name: "FID", value: 1 });
  report({ name: "CLS", value: -0.02 });
  report({ name: "LCP", value: Infinity });
  report({ name: "INP", value: NaN });
  report({ name: "INP", value: 123, navigationType: "back-forward-cache" });
  report({ name: "CLS", value: 0.0117 });
  report({ name: "CLS", value: 0.022 });
  report({ name: "FCP", value: 70.7 });
  expect(send.mock.calls).toEqual([
    [{ event: "app_web_vital", metric: "CLS", viewport: "narrow", units: 12 }],
    [{ event: "app_web_vital", metric: "FCP", viewport: "narrow", units: 71 }],
  ]);
});

test("one original document ticket, opt-out checks at setup and delivery, no cookies", async () => {
  const send = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("PerformanceObserver", class {});
  vi.stubGlobal("innerWidth", 390);
  const getEntriesByType = vi.fn(() => [{ name: location.href }]);
  vi.stubGlobal("performance", { getEntriesByType, now: () => 1 });
  const app = (ticket?: string) => <React.StrictMode>
    <JourneyProvider ticket={ticket}><div /></JourneyProvider>
  </React.StrictMode>;
  try {
    const view = render(app());
    vi.stubGlobal("navigator", { doNotTrack: "1" });
    view.rerender(app("blocked"));
    vi.stubGlobal("navigator", {});
    getEntriesByType.mockReturnValueOnce([{ name: "https://example.test/unrelated" }]);
    view.rerender(app("soft"));
    expect(observe).not.toHaveBeenCalled();
    view.rerender(app("original"));
    view.rerender(app("next"));
    await waitFor(() => expect(observe).toHaveBeenCalledTimes(4));
    const callback = observe.mock.calls[0][0];
    expect(observe.mock.calls.every(([fn]) => fn === callback)).toBe(true);
    send.mockClear();
    callback({ name: "LCP", value: 825, id: "private", entries: [{ url: "private" }] });
    callback({ name: "LCP", value: 900 });
    expect(interaction).toHaveBeenCalledTimes(1);
    const update = interaction.mock.calls[0][0];
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    update({ value: 88 });
    update({ value: 141 });
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(send.mock.calls[1][1].headers["X-Journey-Event"]).toBe("app_web_vital:INP:narrow:141");
    vi.stubGlobal("navigator", { globalPrivacyControl: true });
    callback({ name: "CLS", value: 0.123 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith("/api/analytics/journey", expect.objectContaining({
      credentials: "omit", referrerPolicy: "no-referrer", keepalive: true,
      headers: { "X-Journey-Ticket": "original", "X-Journey-Event": "app_web_vital:LCP:narrow:825" },
    }));
    expect(JSON.stringify(send.mock.calls)).not.toContain("private");
  } finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
