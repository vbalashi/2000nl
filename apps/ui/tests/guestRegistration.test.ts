import { afterEach, expect, test, vi } from "vitest";
import {
  dismissGuestRegistration, finishGuestVisit, forgetGuestRegistration,
  guestVisitStartedAt, pendingGuestRegistration, recordGuestVisit,
} from "@/lib/guest/registration";
import { requestAdmission } from "@/lib/admission/client";

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("admission gets the first successful guest visit time until acknowledged", async () => {
  const started = "Sun, 27 Dec 2026 10:00:00 GMT";
  recordGuestVisit(started);
  recordGuestVisit("Sun, 27 Dec 2026 10:05:00 GMT");
  const fetcher = vi.fn().mockResolvedValue(Response.json({ enabled: false, status: "approved" }));
  vi.stubGlobal("fetch", fetcher);
  await requestAdmission("test");
  expect(fetcher.mock.calls[0][1].headers.get("X-Guest-Opened")).toBe(String(Date.parse(started)));
  finishGuestVisit();
  expect(guestVisitStartedAt()).toBeNull();
});

test("a day-old visit cannot classify a later account as newly registered", () => {
  recordGuestVisit("Sun, 27 Dec 2026 10:00:00 GMT");
  const later = "Mon, 28 Dec 2026 10:01:00 GMT";
  recordGuestVisit(later);
  expect(guestVisitStartedAt()).toBe(String(Date.parse(later)));
});

test("a pending offer retains the original topic across refresh and stays dismissed for that learner", () => {
  const registration = { translationAdopted: true };
  pendingGuestRegistration("new", "market", registration);
  expect(pendingGuestRegistration("new", "starter")).toEqual({ slug: "market", registration });
  expect(pendingGuestRegistration("another", "starter")).toBeUndefined();
  dismissGuestRegistration("new");
  expect(pendingGuestRegistration("new", "market", registration)).toBeUndefined();
  expect(pendingGuestRegistration("another", "market", registration)).toBeDefined();
  forgetGuestRegistration();
  expect(pendingGuestRegistration("another", "starter")).toBeUndefined();
});

test("an abandoned offer expires without renewing itself on refresh", () => {
  vi.useFakeTimers();
  pendingGuestRegistration("new", "market", { translationAdopted: false });
  vi.advanceTimersByTime(29 * 60_000);
  expect(pendingGuestRegistration("new", "market")).toBeDefined();
  vi.advanceTimersByTime(60_000);
  expect(pendingGuestRegistration("new", "market")).toBeUndefined();
});
