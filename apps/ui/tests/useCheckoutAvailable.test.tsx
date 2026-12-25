import React, { type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CommercialPolicyProvider } from "@/lib/accessPolicyClient";
import { useCheckoutAvailable } from "@/lib/billing/useCheckoutAvailable";

const { mode, sandbox, live } = vi.hoisted(() => ({ mode:vi.fn(), sandbox:vi.fn(), live:vi.fn() }));
vi.mock("@/lib/billing/fetchBillingMode", () => ({fetchBillingMode:mode}));
vi.mock("@/lib/billing/fetchSandboxCatalog", () => ({fetchSandboxCatalog:sandbox}));
vi.mock("@/lib/billing/fetchLiveCatalog", () => ({fetchLiveCatalog:live}));

test("a disabled sales channel never requests checkout or retains an old upgrade offer", async () => {
  mode.mockResolvedValueOnce(null).mockResolvedValueOnce("sandbox").mockResolvedValue(null);
  sandbox.mockResolvedValue({checkoutReady:true});
  const wrapper = ({children}:{children:ReactNode}) =>
    <CommercialPolicyProvider enabled>{children}</CommercialPolicyProvider>;
  const { result } = renderHook(() => useCheckoutAvailable("visitor", true), {wrapper});
  await act(async () => {});
  expect(result.current).toBe(false);
  expect(sandbox).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(result.current).toBe(true));
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(result.current).toBe(false));
  expect(sandbox).toHaveBeenCalledOnce();
  expect(live).not.toHaveBeenCalled();
});
