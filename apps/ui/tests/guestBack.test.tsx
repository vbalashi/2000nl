import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { PremiumOffer } from "@/components/billing/PremiumOffer";
import { LearningLanguageWelcome } from "@/components/onboarding/LearningLanguageWelcome";
import { FirstRunWelcome } from "@/components/onboarding/FirstRunWelcome";
import { OnboardingProvider } from "@/components/onboarding/Onboarding";
import { parseTourRecord, tourStorageKey } from "@/lib/onboarding/model";

vi.mock("@/lib/languages/languageCatalog.json", () => ({ default: [{ code: "nl", name: "Dutch", codes: ["nl"] }] }));

async function back() {
  await waitFor(() => expect(history.state?.__backLayer).toBeTruthy());
  await act(async () => {
    const changed = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    history.back();
    await changed;
  });
}

async function expectRoot() {
  await Promise.resolve();
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
}

beforeEach(async () => {
  localStorage.clear();
  await expectRoot();
});

test("Back collapses manual code entry and leaves the root login form alone", async () => {
  render(<AuthScreen />);
  await expectRoot();
  fireEvent.click(screen.getByRole("button", { name: /already have a code/i }));
  await back();
  expect(screen.queryByLabelText(/enter your code/i)).toBeNull();
  await expectRoot();
});

test("Back returns from a restored code prompt without losing the address", async () => {
  localStorage.setItem("auth:pendingOtpEmail", "qa@example.invalid");
  render(<AuthScreen />);
  await back();
  expect(screen.getByLabelText(/email address/i)).toHaveValue("qa@example.invalid");
  expect(localStorage.getItem("auth:pendingOtpEmail")).toBeNull();
  await expectRoot();
});

test("Back and native cancel each return one step and never submit the language wizard", async () => {
  const confirm = vi.fn();
  render(<LearningLanguageWelcome language="en" options={[{code:"nl", paused:false}]} onRetry={vi.fn()} onConfirm={confirm} />);
  await expectRoot();
  expect(screen.getByRole("dialog")).toHaveAttribute("closedby", "none");
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  await back();
  expect(screen.queryByRole("menu")).toBeNull();
  await expectRoot();
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("dialog")).toHaveAttribute("closedby", "closerequest");
  await waitFor(() => expect(history.state?.__backLayer).toBe(1));
  await back();
  expect(screen.getByRole("heading", { name: "Choose your translation language" })).toBeVisible();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  fireEvent.click(screen.getByRole("button", { name: "Dutch" }));
  await screen.findByRole("textbox", { name: "Search languages" });
  await waitFor(() => expect(history.state?.__backLayer).toBe(2));
  await back();
  expect(screen.queryByRole("textbox", { name: "Search languages" })).toBeNull();
  expect(screen.getByRole("button", { name: "Dutch" })).toBeVisible();
  await back();
  expect(screen.getByRole("heading", { name: "Choose your interface language" })).toBeVisible();
  await expectRoot();
  expect(screen.getByRole("dialog")).toHaveAttribute("closedby", "none");
  expect(confirm).not.toHaveBeenCalled();
});

test("Back cancels a restarted wizard only at its first step", async () => {
  const cancel = vi.fn();
  const host = render(<LearningLanguageWelcome language="en" options={[]} onRetry={vi.fn()} onConfirm={vi.fn()} onCancel={cancel} />);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await back();
  expect(cancel).not.toHaveBeenCalled();
  await back();
  expect(cancel).toHaveBeenCalledOnce();
  host.unmount();
  await expectRoot();
});

test("the mandatory welcome does not claim Back", async () => {
  render(<FirstRunWelcome language="en" material="loading" onRetry={vi.fn()} onContinue={vi.fn()} onManageLanguages={vi.fn()} />);
  expect(screen.getByRole("dialog")).toHaveAttribute("closedby", "none");
  await expectRoot();
});

test("Back suspends a running tour in place without completing it", async () => {
  const port = { prepare: vi.fn(), completeCore: vi.fn(), pause: vi.fn() };
  render(<OnboardingProvider userId="guest-test" autoStart language="en" port={port}>{null}</OnboardingProvider>);
  await back();
  expect(parseTourRecord(localStorage.getItem(tourStorageKey("guest-test")))?.status).toBe("paused");
  expect(port.completeCore).not.toHaveBeenCalled();
  expect(port.pause).not.toHaveBeenCalled();
  await expectRoot();
});

test("an in-app offer handles Back, a standalone offer leaves navigation to the browser", async () => {
  const dismiss = vi.fn();
  const client = { prepare: async () => null, start: vi.fn(), status: vi.fn() };
  const host = render(<PremiumOffer language="en" entry="settings" onDismiss={dismiss} checkoutClient={client} />);
  await back();
  expect(dismiss).toHaveBeenCalledOnce();
  host.rerender(<PremiumOffer language="en" entry="legacy" checkoutClient={client} />);
  await expectRoot();
});
