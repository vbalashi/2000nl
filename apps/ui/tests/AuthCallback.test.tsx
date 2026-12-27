import React from "react";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const auth = vi.hoisted(() => ({ initialize: vi.fn(), getSession: vi.fn(), exchangeCodeForSession: vi.fn() }));
const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { auth } }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
import { saveConnectLoginResume, takeConnectLoginResume } from "@/lib/connect/connectLoginResume";
import AuthCallbackPage from "@/app/auth/callback/page";

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.stubGlobal("React", React);
  window.history.replaceState({}, "", "/auth/callback?code=synthetic-used-code");
  auth.initialize.mockResolvedValue({ error: null });
  auth.getSession.mockResolvedValue({ data: { session: { user: { id: "synthetic-user" } } }, error: null });
  // detectSessionInUrl already consumed the verifier and saved the session.
  auth.exchangeCodeForSession.mockResolvedValue({ error: new Error("both auth code and code verifier should be non-empty") });
});

afterEach(() => { vi.unstubAllGlobals(); });

test("SDK-completed PKCE login reaches the app without a false auth_failed URL", async () => {
  render(<AuthCallbackPage />);
  await waitFor(() => expect([...navigation.push.mock.calls, ...navigation.replace.mock.calls].map(([url]) => url)).toEqual(["/"]));
  expect(navigation.replace).toHaveBeenCalledWith("/");
  expect(navigation.push).not.toHaveBeenCalled();
  expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
});

test("missing session does not claim successful authentication", async () => {
  window.history.replaceState({}, "", "/auth/callback");
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/?error=auth_failed"));
});

test("provider callback failure is not hidden by an older saved session", async () => {
  window.history.replaceState({}, "", "/auth/callback?error=access_denied");
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/?error=auth_failed"));
  expect(auth.getSession).not.toHaveBeenCalled();
});

test("failed SDK initialization does not reuse an older session", async () => {
  auth.initialize.mockResolvedValue({ error: new Error("invalid code") });
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/?error=auth_failed"));
  expect(auth.getSession).not.toHaveBeenCalled();
});

test("unexpected session failure reaches the generic failure page", async () => {
  auth.getSession.mockRejectedValue(new Error("synthetic unavailable"));
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/?error=auth_failed"));
});

test("StrictMode callback replay still navigates only once", async () => {
  render(<React.StrictMode><AuthCallbackPage /></React.StrictMode>);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/"));
  expect(navigation.replace).toHaveBeenCalledTimes(1);
  expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
});

const connectRequest = "/connect/authorize?" + new URLSearchParams({
  response_type: "code", client_id: "audiofilms_web", scope: "platform:read platform:write offline_access",
  redirect_uri: "http://127.1:4198/api/watch/auth/callback", state: "opaque%state+fixture",
  code_challenge_method: "S256", code_challenge: "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG",
});

test("successful callback resumes the same Connect request once", async () => {
  saveConnectLoginResume(connectRequest);
  render(<React.StrictMode><AuthCallbackPage /></React.StrictMode>);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledTimes(1));
  const destination = new URL(navigation.replace.mock.calls[0][0], window.location.origin);
  const expected = new URL(connectRequest, window.location.origin);
  expect(destination.pathname).toBe(expected.pathname);
  expect(Object.fromEntries(destination.searchParams)).toEqual(Object.fromEntries(expected.searchParams));
  expect(takeConnectLoginResume()).toBeUndefined();
});

test.each([
  ["provider error", "/auth/callback?error=access_denied", "/?error=auth_failed"],
  ["missing callback code", "/auth/callback", "/"],
])("does not resume pending Connect after %s", async (_scenario, callback, destination) => {
  saveConnectLoginResume(connectRequest);
  window.history.replaceState({}, "", callback);
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledExactlyOnceWith(destination));
  expect(takeConnectLoginResume()).toBeUndefined();
});

test.each([
  "https://external.invalid/connect/authorize",
  "//external.invalid/connect/authorize",
  "/connect/authorize?next=//external.invalid",
  connectRequest + "&state=duplicate",
])("rejects an invalid saved Connect continuation: %s", async (destination) => {
  saveConnectLoginResume(destination);
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/"));
});

test("drops an expired Connect continuation", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
  saveConnectLoginResume(connectRequest);
  now.mockReturnValue(601_001);
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/"));
  now.mockRestore();
});

test.each([
  ["supermarket-a1", "/collections/supermarket-a1"],
  ["%2F%2Fevil.example", "/"],
  ["..%2Fshare", "/"],
])("collection callback accepts a public slug only (%s)", async (slug, path) => {
  window.history.replaceState({}, "", "/auth/callback?code=test&collection=" + slug);
  render(<AuthCallbackPage />);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith(path));
});

test.each([
  ["?code=success", "/?destination=library&collectionId=7d47ec82-b680-4777-a0c2-3953139bdd50"],
  ["?error=denied", "/?error=auth_failed"],
  ["?code=success&collection=groceries", "/collections/groceries"],
  ["", "/"],
])("only a successful sign-in with no public collection resumes the private link (%s)", async (query, expected) => {
  const {rememberCollectionLogin, takeCollectionLogin} = await import("@/lib/collections/linkedCollection");
  rememberCollectionLogin("7d47ec82-b680-4777-a0c2-3953139bdd50");
  history.replaceState({}, "", "/auth/callback" + query);
  render(<AuthCallbackPage/>);
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledExactlyOnceWith(expected));
  expect(takeCollectionLogin()).toBeUndefined();
});
