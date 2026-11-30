import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SandboxBillingSection } from "@/components/navigation/SandboxBillingSection";

vi.mock("@/lib/billing/fetchBillingMode", () => ({
  fetchBillingMode: async () => "sandbox",
}));
vi.mock("@/lib/billing/fetchSandboxCatalog", () => ({
  fetchSandboxCatalog: async () => null,
}));
vi.mock("@/lib/platform/platformV2Http", () => ({
  authenticatedJsonHeaders: async () => ({ Authorization: "Bearer fixture" }),
}));
vi.mock("@/components/training/wordlist/useAssistantAccess", () => ({
  useAssistantAccess: () => ({ allowances: null }),
}));

const portalUrl = "https://sandbox-customer-portal.paddle.com/cpl_fixture?token=fixture";
const fetchBilling = vi.fn();

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", fetchBilling);
  fetchBilling.mockReset();
  fetchBilling.mockImplementation(async (url: string) => {
    if (url.endsWith("/portal")) return Response.json({ url: portalUrl });
    return Response.json({
      access: { active: true },
      actions: { cancel: true },
    });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("opens the authenticated portal in a separate tab and refreshes billing on return", async () => {
  const popupDocument = document.implementation.createHTMLDocument();
  const linkClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const tab = { document: popupDocument, opener: window, closed: false, close: vi.fn() };
  const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  render(<SandboxBillingSection language="en" userId="learner" offerOpen={false} />);

  fireEvent.click(await screen.findByRole("button", { name: "Cancel subscription" }));
  expect(open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(tab.opener).toBeNull();
  await waitFor(() => expect(linkClick).toHaveBeenCalledOnce());
  const link = popupDocument.querySelector("a");
  expect(link?.getAttribute("href")).toBe(portalUrl);
  expect(link?.getAttribute("rel")).toBe("noreferrer");
  expect(tab.close).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Premium" })).toBeInTheDocument();

  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(fetchBilling.mock.calls.filter(([url]) => url.endsWith("/access"))).toHaveLength(2));
});

test("offers a direct external link when a new tab cannot be opened", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  render(<SandboxBillingSection language="en" userId="learner" offerOpen={false} />);

  fireEvent.click(await screen.findByRole("button", { name: "Cancel subscription" }));
  const link = await screen.findByRole("link", { name: "Open Paddle portal" });
  expect(link).toHaveAttribute("href", portalUrl);
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});
