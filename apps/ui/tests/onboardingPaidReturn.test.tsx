import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { PremiumOffer } from "@/components/billing/PremiumOffer";
import type { SandboxCheckoutClient } from "@/components/billing/SandboxPlanCheckout";

vi.stubGlobal("React", React);

async function openOnboardingCheckout(status: SandboxCheckoutClient["status"]) {
  const onDismiss = vi.fn();
  const client: SandboxCheckoutClient = {
    prepare: async () => ({
      checkoutReady: true,
      fulfillment: true,
      offer: {
        amounts: { month: "€6.00", year: "€60.00" },
        open: (_transactionId, events) => {
          events.onPhase("completed");
          events.onClose(false);
          return { dispose: vi.fn(), closeIfUnpaid: () => false };
        },
      },
    }),
    start: async () => ({ transactionId: "inline-transaction", receipt: "inline-receipt" }),
    status,
  };
  render(<PremiumOffer entry="onboarding" language="en" checkoutMode="live" checkoutClient={client} onDismiss={onDismiss} />);
  await screen.findByText("€60.00");
  fireEvent.click(screen.getByRole("button", { name: "Continue to checkout" }));
  const verify = await screen.findByRole("button", { name: "Check payment" });
  expect(screen.queryByRole("button", { name: "Continue training" })).toBeNull();
  return { verify, onDismiss };
}

test("only a server-confirmed payment lets a new learner continue from inline checkout", async () => {
  const status = vi.fn()
    .mockRejectedValueOnce(new Error("temporary error"))
    .mockResolvedValueOnce("pending")
    .mockResolvedValueOnce("completed");
  const { verify, onDismiss } = await openOnboardingCheckout(status);
  fireEvent.click(verify);
  await screen.findByText("Could not check the payment. Try again.");
  expect(screen.queryByRole("button", { name: "Continue training" })).toBeNull();
  fireEvent.click(verify);
  await screen.findByText("Paddle has not confirmed the payment yet. Check again after checkout.");
  await waitFor(() => expect(history.state?.__backLayer).toBeTruthy());
  await act(async () => {
    const changed = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    history.back();
    await changed;
  });
  expect(onDismiss).not.toHaveBeenCalled();
  expect(history.state?.__backLayer).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onDismiss).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Continue training" })).toBeNull();

  fireEvent.click(verify);
  const proceed = await screen.findByRole("button", { name: "Continue training" });
  await waitFor(() => expect(proceed).toHaveFocus());
  expect(status).toHaveBeenLastCalledWith("inline-receipt");
  fireEvent.click(proceed);
  expect(onDismiss).toHaveBeenCalledOnce();
});

test("a canceled payment keeps the plan selection and Free path available", async () => {
  const { verify, onDismiss } = await openOnboardingCheckout(async () => "canceled");
  fireEvent.click(verify);
  const chooseAgain = await screen.findByRole("button", { name: "Start another checkout" });
  expect(screen.queryByRole("button", { name: "Continue training" })).toBeNull();
  fireEvent.click(chooseAgain);
  fireEvent.click(screen.getByRole("button", { name: "Continue with Free" }));
  expect(onDismiss).toHaveBeenCalledOnce();
});
