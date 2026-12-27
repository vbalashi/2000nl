import uk from "@/locales/uk.json";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

const signInWithOtp = vi.fn();
const verifyOtp = vi.fn();
const signInWithOAuth = vi.fn();

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    auth: {
      signInWithOtp,
      verifyOtp,
      signInWithOAuth,
    },
  },
}));

const { AuthScreen } = await import("@/components/auth/AuthScreen");

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();

  // Ensure predictable language (AuthScreen auto-detects lang).
  try {
    Object.defineProperty(navigator, "language", {
      configurable: true,
      value: "en-US",
    });
  } catch {
    // ignore
  }
});

afterEach(() => {
  localStorage.removeItem("onboarding_language");
});

test("OTP code entry is available as a fallback without requiring resend", async () => {
  verifyOtp.mockResolvedValue({ error: null });

  render(<AuthScreen />);

  fireEvent.change(screen.getByLabelText(/email address/i), {
    target: { value: "user@test.com" },
  });

  fireEvent.click(screen.getByRole("button", { name: /already have a code/i }));

  fireEvent.change(screen.getByLabelText(/enter your code/i), {
    target: { value: "12345678" },
  });

  fireEvent.click(screen.getAllByRole("button", { name: /verify code/i })[0]);

  await waitFor(() =>
    expect(verifyOtp).toHaveBeenCalledWith({
      email: "user@test.com",
      token: "12345678",
      type: "email",
    })
  );
});

test("restores pending OTP email from localStorage so users can return from mail app", async () => {
  localStorage.setItem("auth:pendingOtpEmail", "restore@test.com");

  render(<AuthScreen />);

  // OTP view is shown and displays the email.
  expect(await screen.findByText("restore@test.com")).toBeInTheDocument();
  expect(screen.getByLabelText(/enter your code/i)).toBeInTheDocument();
});

test("sending an OTP stores pending email so refresh/reopen keeps the code-entry view", async () => {
  signInWithOtp.mockResolvedValue({ error: null });

  render(<AuthScreen />);

  fireEvent.change(screen.getByLabelText(/email address/i), {
    target: { value: "persist@test.com" },
  });

  fireEvent.click(screen.getByRole("button", { name: /send login code/i }));

  await waitFor(() =>
    expect(localStorage.getItem("auth:pendingOtpEmail")).toBe("persist@test.com")
  );
});



test("Ukrainian sign-in and provider failures use the catalog without leaking provider details", async () => {
  localStorage.setItem("onboarding_language", "uk");
  signInWithOtp.mockResolvedValue({error: {message: "RAW_PROVIDER_DETAIL"}});
  render(<AuthScreen />);
  const copy = uk.features.auth;
  expect(await screen.findByText(copy.title)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(copy.emailLabel), {target: {value: "user@example.invalid"}});
  fireEvent.click(screen.getByRole("button", {name: copy.submitButton}));
  expect(await screen.findByText(copy.sendError)).toBeInTheDocument();
  expect(screen.queryByText("RAW_PROVIDER_DETAIL")).not.toBeInTheDocument();
});

test("collection sign-in keeps the same public destination for email and Google", async () => {
  const path = "/auth/callback?collection=groceries";
  signInWithOtp.mockResolvedValue({ error: null });
  signInWithOAuth.mockResolvedValue({ error: new Error("cancelled") });
  render(<AuthScreen collectionSlug="groceries" />);
  fireEvent.click(screen.getByRole("button", { name: /continue with google/i }));
  await waitFor(() => expect(signInWithOAuth.mock.calls.at(-1)?.[0].options.redirectTo).toContain(path));
  fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "member@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: /send login code/i }));
  await waitFor(() => expect(signInWithOtp.mock.calls.at(-1)?.[0].options.emailRedirectTo).toContain(path));
});

test("personal library sign-in keeps the collection in this tab, outside the provider URL", async () => {
  const { takeCollectionLogin } = await import("@/lib/collections/linkedCollection");
  const path = "/?destination=library&collectionId=7d47ec82-b680-4777-a0c2-3953139bdd50";
  history.replaceState({}, "", path);
  try {
    signInWithOtp.mockResolvedValue({error:null});
    render(<AuthScreen/>);
    fireEvent.change(screen.getByLabelText(/email address/i), {target:{value:"member@example.test"}});
    fireEvent.click(screen.getByRole("button", {name:/send login code/i}));
    await waitFor(() => expect(signInWithOtp).toHaveBeenCalledOnce());
    expect(signInWithOtp.mock.calls[0][0].options.emailRedirectTo).toMatch(/\/auth\/callback$/);
    expect(takeCollectionLogin()).toBe(path);
  } finally {
    history.replaceState({}, "", "/");
  }
});
