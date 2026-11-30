import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { SandboxCheckoutReturn } from "@/app/billing/return/SandboxCheckoutReturn";
import { saveSandboxWebsiteCheckout } from "@/lib/billing/sandboxTransactionClient";

const authenticatedHeaders = vi.hoisted(() => vi.fn().mockResolvedValue({ Authorization: "Bearer fixture" }));
vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: authenticatedHeaders }));

const host = "checkout-preview.dilum.io";
const fetchStatus = vi.fn();

beforeEach(() => {
  sessionStorage.clear();
  fetchStatus.mockReset();
  vi.stubGlobal("React", React);
});

test("returns to the sandbox transaction and checks payment through the authenticated app", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = fetchStatus;
  try {
    const url = `https://${host}/checkout/?_ptxn=txn_${"t".repeat(26)}`;
    saveSandboxWebsiteCheckout({ receipt: "test-receipt", url });
    fetchStatus.mockResolvedValueOnce(Response.json({ status: "pending" }));
    fetchStatus.mockResolvedValueOnce(Response.json({ status: "completed" }));
    render(<SandboxCheckoutReturn checkoutHost={host} fulfillment />);
    expect((await screen.findByRole("link", { name: "Continue to test checkout" })).getAttribute("href")).toBe(url);
    expect(JSON.parse(fetchStatus.mock.calls[0][1].body)).toEqual({ receipt: "test-receipt" });
    fireEvent.click(screen.getByRole("button", { name: "Check test payment" }));
    expect(await screen.findByText("Paddle confirmed the test payment. Check your access in Settings.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Continue to test checkout" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Dilum" }).getAttribute("href")).toBe("/?destination=settings");
  } finally {
    globalThis.fetch = previousFetch;
  }
});
