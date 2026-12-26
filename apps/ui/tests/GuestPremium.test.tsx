import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CollectionEntry } from "@/components/guest/CollectionEntry";
import { CommercialPolicyProvider } from "@/lib/accessPolicyClient";
import { JourneyProvider } from "@/lib/analytics/JourneyProvider";
import { noteCollectionLogin } from "@/lib/diagnostics/collectionMilestones";
import { markGuestTranslationPrompted } from "@/lib/guest/translationPreference";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));
vi.mock("@/lib/auth/browserSession", () => ({
  readBrowserSessionBeforeDeadline: async () => ({ data: { session: { user: { id: "learner" }, access_token: "test" } } }),
}));
vi.mock("@/components/auth/AuthScreen", () => ({
  AuthScreen: ({ onReturn, premium }: { onReturn: () => void; premium: boolean }) =>
    <button onClick={onReturn}>{premium ? "Cancel upgrade login" : "Cancel"}</button>,
}));
vi.mock("@/components/billing/SandboxPlanCheckout", () => ({
  SandboxPlanCheckout: () => <div>Plan selection</div>,
}));
vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: async () => ({}) }));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  history.replaceState({}, "", "/");
});

function setup(initial = 20, free = true) {
  history.replaceState({}, "", "/collections/market");
  markGuestTranslationPrompted();
  const signals: string[] = [];
  const writes: string[] = [];
  const requests: string[] = [];
  let completed = initial;
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (url === "/api/analytics/journey") {
      signals.push(new Headers(init.headers).get("x-journey-event")!);
      return new Response(null, {status: 204});
    }
    if (url.endsWith("&kind=details")) return Response.json({});
    if (url.startsWith("/api/billing/")) {
      requests.push(url);
      return Response.json({mode: "live"});
    }
    if (init.method === "POST") { writes.push(url); completed++; }
    const account = url.startsWith("/api/collections/");
    return Response.json({
      slug: "market", title: "Market", language: "nl", level: "A1", count: 39,
      collectionId: account ? "list" : undefined, completed, started: completed, startedToday: completed,
      allowance: account && !free ? null : {
        limit: 20, used: completed, remaining: 20 - completed, resetsAt: new Date(Date.now()+3600000).toISOString(),
      },
      card: completed === 20 ? null : { id: "id", word: "woord", definition: "meaning" },
    });
  });
  const entry = (userId?: string) => <CommercialPolicyProvider enabled><JourneyProvider ticket="test">
    <CollectionEntry key={userId ?? "guest"} slug="market" userId={userId}><div>Account</div></CollectionEntry>
  </JourneyProvider></CommercialPolicyProvider>;
  const view = render(entry());
  return { signals, writes, requests, login() { noteCollectionLogin(); view.rerender(entry("learner")); } };
}
const upgrade = async () => fireEvent.click(await screen.findByRole("button", {name: "Upgrade to Premium"}));

test("card 20 leads to sign-in first and resumes Premium once without importing progress", async () => {
  const { signals, writes, requests, login } = setup(19);
  for (const label of ["Continue training", "Show answer", "Learn"]) fireEvent.click(await screen.findByText(label));
  await screen.findByText("That’s all for today");
  await upgrade();
  await screen.findByText("Cancel upgrade login");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(requests).toEqual(["/api/billing/mode?guest=1"]);
  expect(sessionStorage.getItem("collection:save")).toBeNull();
  login();
  await screen.findByText("Plan selection");
  expect(sessionStorage.getItem("collection:premium")).toBeNull();
  expect(writes).toEqual(["/api/guest/market"]);
  expect(signals.filter(s => /premium|signin/.test(s))).toEqual([
    "premium_offer_viewed:guest", "premium_clicked:guest", "guest_signin_opened", "guest_signin_completed", "guest_premium_opened",
  ]);
  fireEvent.click(screen.getByRole("button", {name: "Close"}));
  await screen.findByRole("button", {name: "Save"});
  expect(screen.queryByRole("dialog")).toBeNull();
});

test.each(["cancel", "expire", "different collection", "already Premium"])("limit on overview respects %s", async reason => {
  const { login, writes, signals } = setup(20, reason !== "already Premium");
  await upgrade();
  const cancel = await screen.findByText("Cancel upgrade login");
  if (reason === "cancel") {
    fireEvent.click(cancel);
    await waitFor(() => expect(sessionStorage.getItem("collection:premium")).toBeNull());
  }
  if (reason === "expire" || reason === "different collection") sessionStorage.setItem("collection:premium",
    JSON.stringify({slug: reason === "expire" ? "market" : "other", until: Date.now() + (reason === "expire" ? -1 : 60000)}));
  login();
  await screen.findByRole("button", { name: "Save" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(signals).not.toContain("guest_premium_opened");
  expect(writes).toHaveLength(0);
});
