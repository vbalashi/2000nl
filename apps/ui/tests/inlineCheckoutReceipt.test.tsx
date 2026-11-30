import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PremiumOffer } from "@/components/billing/PremiumOffer";
import type { SandboxCheckoutClient } from "@/components/billing/SandboxPlanCheckout";
import { abandonLiveCheckout, getLiveCheckoutStatus, startLiveCheckout } from "@/lib/billing/liveTransactionClient";
import { abandonSandboxCheckout, getSandboxCheckoutStatus, startSandboxCheckout } from "@/lib/billing/sandboxTransactionClient";
import { InvalidCheckoutReceipt } from "@/lib/billing/websiteCheckoutClient";

vi.mock("@/lib/platform/platformV2Http", () => ({
  authenticatedJsonHeaders: async () => ({ authorization: "Bearer fixture" }),
}));

afterEach(() => { vi.unstubAllGlobals(); });

async function openInline(mode: "sandbox" | "live", entry: "onboarding" | "assistant" | "settings" | "legacy", abandoned = false) {
  vi.stubGlobal("React", React);
  const onDismiss = vi.fn();
  const dispose = vi.fn();
  const client: SandboxCheckoutClient = {
    prepare: async () => ({
      checkoutReady: true,
      fulfillment: true,
      offer: {
        amounts: { month: "€6", year: "€60" },
        open: (_id, events) => {
          if (!abandoned) events.onPhase("completed");
          events.onClose(abandoned);
          return { closeIfUnpaid() {}, dispose };
        },
      },
    }),
    ...(mode === "live"
      ? { start: startLiveCheckout, status: getLiveCheckoutStatus, abandon: abandonLiveCheckout }
      : { start: startSandboxCheckout, status: getSandboxCheckoutStatus }),
  };
  render(<PremiumOffer entry={entry} onDismiss={onDismiss} language="en" checkoutMode={mode} checkoutClient={client} />);
  await screen.findByText("€60");
  fireEvent.click(screen.getByRole("button", { name: mode === "live" ? "Continue to checkout" : "Continue to test checkout" }));
  return { onDismiss, dispose };
}

function mockTransactions(...results: Response[]) {
  const requests: { url: string; body: object }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(init.headers).toEqual({ authorization: "Bearer fixture" });
    requests.push({ url, body: JSON.parse(init.body as string) });
    const result = results.shift();
    if (!result) throw new Error("Unexpected request");
    return result;
  });
  return requests;
}

const start = () => Response.json({ transactionId: "txn_fixture", receipt: "receipt_fixture" });
const invalid = () => Response.json({ error: "invalid_receipt" }, { status: 400 });

test.each([
  ["live", "onboarding"], ["sandbox", "assistant"], ["sandbox", "legacy"],
] as const)("%s %s exposes account settings and releases checkout only when the receipt is invalid", async (mode, entry) => {
  const requests = mockTransactions(start(), Response.json({ error: "other" }, { status: 400 }),
    Response.json({ status: "pending" }), invalid());
  const { onDismiss, dispose } = await openInline(mode, entry);
  const verify = await screen.findByRole("button", { name: mode === "live" ? "Check payment" : "Check test payment" });
  fireEvent.click(verify);
  await screen.findByText("Could not check the payment. Try again.");
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  fireEvent.click(verify);
  await screen.findByText("Paddle has not confirmed the payment yet. Check again after checkout.");
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  fireEvent.click(verify);

  const settings = await screen.findByRole("link", { name: "Settings" });
  expect(settings).toHaveFocus();
  expect(settings).toHaveAttribute("href", "/?destination=settings");
  expect(screen.getByRole("status")).toHaveTextContent("choose Billing & subscriptions to check your subscription");
  expect(screen.queryByText(/Paddle confirmed the/)).toBeNull();
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByRole("button", { name: /check.*payment/i })).toBeNull();
  expect(dispose).toHaveBeenCalledOnce();
  if (entry === "legacy") {
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("aria-disabled", "false");
  } else {
    fireEvent.click(screen.getByRole("button", { name: entry === "onboarding" ? "Continue training" : "Close" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  }
  const url = `/api/billing/${mode}/transaction`;
  expect(requests).toEqual([{ url, body: { plan: "year" } }, ...Array(3).fill({ url, body: { receipt: "receipt_fixture" } })]);
});

test("an expired live abandonment receipt releases the offer without retrying cancellation or starting another payment", async () => {
  const requests = mockTransactions(start(), invalid());
  const { onDismiss } = await openInline("live", "settings", true);
  await screen.findByRole("link", { name: "Settings" });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(requests.map(request => request.body)).toEqual([{ plan: "year" }, { abandon: "receipt_fixture" }]);
});

test("sandbox abandonment distinguishes an invalid receipt from a transient failure", async () => {
  mockTransactions(invalid(), Response.json({ error: "provider_unavailable" }, { status: 503 }));
  await expect(abandonSandboxCheckout("fixture")).rejects.toBeInstanceOf(InvalidCheckoutReceipt);
  await expect(abandonSandboxCheckout("fixture")).rejects.not.toBeInstanceOf(InvalidCheckoutReceipt);
});
