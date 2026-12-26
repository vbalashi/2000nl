import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { JourneyProvider, createJourney } from "@/lib/analytics/JourneyProvider";
import { DailyExerciseLimit } from "@/components/training/DailyExerciseLimit";

const { available } = vi.hoisted(() => ({ available: vi.fn() }));
vi.mock("@/lib/billing/useCheckoutAvailable", () => ({ useCheckoutAvailable: available }));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("no switch or privacy opt-out suppresses reports and answer metadata", () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const headers = new Headers();
  createJourney().click("learn");
  for (const privacy of [{ doNotTrack: "1" }, { globalPrivacyControl: true }]) {
    vi.stubGlobal("navigator", privacy);
    const journey = createJourney("proof");
    journey.attach(headers);
    journey.click("audio");
  }
  expect(headers.has("x-journey-ticket")).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

test.each(["visitor", "learner"])("reports only a rendered offer, once, and preserves navigation for %s", userId => {
  vi.stubGlobal("IntersectionObserver", undefined);
  const send = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", send);
  vi.spyOn(document, "referrer", "get").mockReturnValue("https://2000nl.app/nl/?private");
  const exit = vi.fn(), upgrade = vi.fn();
  const panel = () => <React.StrictMode><JourneyProvider ticket="proof">
    <DailyExerciseLimit userId={userId} language="en" onUpgrade={upgrade} onExit={exit} />
  </JourneyProvider></React.StrictMode>;
  available.mockReturnValue(false);
  const view = render(panel());
  expect(send).toHaveBeenCalledTimes(2);
  available.mockReturnValue(true);
  view.rerender(panel());
  view.rerender(panel());
  fireEvent.click(screen.getByText("Upgrade to Premium"));
  fireEvent.click(screen.getByText("Back to training overview"));
  expect(exit).toHaveBeenCalledOnce();
  expect(upgrade).toHaveBeenCalledOnce();
  const scope = userId === "visitor" ? "guest" : "account";
  expect(send.mock.calls.map(([, init]) => init.headers["X-Journey-Event"])).toEqual([
    "daily_limit_viewed:" + scope, "app_opened:landing", "premium_offer_viewed:" + scope,
    "premium_clicked:" + scope, "limit_back:" + scope,
  ]);
  expect(send.mock.calls[3][1]).toMatchObject({ keepalive: true, referrerPolicy: "no-referrer",
    credentials: userId === "visitor" ? "same-origin" : "omit" });
  expect(JSON.stringify(send.mock.calls)).not.toContain("private");
  expect(JSON.stringify(send.mock.calls)).not.toContain("learner");
});

test("a mounted limit behind a different screen is not an impression", () => {
  const send = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", send);
  available.mockReturnValue(true);
  let observe!: (entries: Partial<IntersectionObserverEntry>[]) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: typeof observe) { observe = cb; }
    observe() {}
    disconnect() {}
  });
  const panel = render(<JourneyProvider ticket="proof">
    <DailyExerciseLimit userId="visitor" language="en" onUpgrade={vi.fn()} />
  </JourneyProvider>);
  const targets = Array.from(panel.container.querySelectorAll("section,button"));
  expect(targets.length).toBe(2);
  observe(targets.map(target => ({ target, isIntersecting: false })));
  expect(send).toHaveBeenCalledOnce();
  observe(targets.map(target => ({ target, isIntersecting: true })));
  observe(targets.map(target => ({ target, isIntersecting: true })));
  expect(send).toHaveBeenCalledTimes(3);
});
