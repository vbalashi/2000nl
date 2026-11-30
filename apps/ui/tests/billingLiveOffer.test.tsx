import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SandboxPlanCheckout, type SandboxCheckoutClient } from "@/components/billing/SandboxPlanCheckout";

vi.stubGlobal("React", React);

const client: SandboxCheckoutClient = {
  prepare: vi.fn().mockResolvedValue({
    offer: { amounts: { month: "€6.00", year: "€60.00" }, open: vi.fn() },
    checkoutReady: true, fulfillment: true,
  }),
  start: vi.fn(), status: vi.fn(),
};

describe("live offer copy", () => {
  it("offers an explicit recovery action and reports a pending checkout", async () => {
    const cancelPending = vi.fn().mockResolvedValue("pending");
    render(<SandboxPlanCheckout language="en" mode="live" client={{ ...client, cancelPending }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel unfinished checkout" }));
    expect(await screen.findByText("Your previous checkout is still being processed. Please wait before trying again.")).toBeTruthy();
    expect(cancelPending).toHaveBeenCalledTimes(1);
  });
  it("shows live payment terms instead of Sandbox labels", async () => {
    const prepare = async () => {
      const prepared = await client.prepare(new AbortController().signal);
      return prepared && { ...prepared, websiteCheckoutHost: "checkout-preview.dilum.io" };
    };
    render(<SandboxPlanCheckout language="en" mode="live" client={{ ...client, prepare }} />);
    expect(await screen.findByText("€6.00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue to checkout" })).toBeTruthy();
    expect(screen.getByText("Payments are processed securely by Paddle.")).toBeTruthy();
    expect(screen.queryByText(/test checkout/i)).toBeNull();
  });
});
