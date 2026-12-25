import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CollectionDiagnostics } from "@/components/guest/CollectionDiagnostics";
import { collectionEvent } from "@/components/guest/CollectionContinuation";
import { noteCollectionLogin, takeCollectionLogin } from "@/lib/diagnostics/collectionMilestones";
import { POST } from "@/app/api/diagnostics/collections/route";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("the optional listener sends just one allowed name, without credentials, referrer or body", () => {
  const send = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", send);
  collectionEvent("opened", "private");
  expect(send).not.toHaveBeenCalled();
  const view = render(<CollectionDiagnostics />);
  collectionEvent("opened", "private");
  window.dispatchEvent(new CustomEvent("2000nl:collection", { detail: { name: "private" } }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("/api/diagnostics/collections", {
    method: "POST", credentials: "omit", mode: "same-origin", redirect: "error",
    referrerPolicy: "no-referrer", cache: "no-store", headers: { "X-Collection-Milestone": "opened" },
  });
  vi.stubGlobal("navigator", { globalPrivacyControl: true });
  collectionEvent("first_step");
  vi.stubGlobal("navigator", { doNotTrack: "1" });
  collectionEvent("fifth_step");
  vi.stubGlobal("navigator", {});
  view.unmount();
  collectionEvent("returned");
  expect(send).toHaveBeenCalledTimes(1);
});

test("the server is opt-in and emits one aggregate with no user or freeform fields", async () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  function post(headers: Record<string, string> = {}) {
    return POST(new Request("https://example.invalid/api/diagnostics/collections", {
      method: "POST", headers: { "sec-fetch-site": "same-origin", "x-collection-milestone": "closed", ...headers },
    }));
  }
  vi.stubEnv("COLLECTION_DIAGNOSTICS_ENABLED", undefined);
  await post();
  vi.stubEnv("COLLECTION_DIAGNOSTICS_ENABLED", "true");
  await post({ "sec-fetch-site": "same-site" });
  await post({ "sec-gpc": "1" });
  await post({ dnt: "1" });
  await post({ authorization: "private" });
  await post({ cookie: "private" });
  await post({ "x-collection-milestone": "private" });
  await post();
  await post();
  await post({ "x-collection-milestone": "daily_limit" });
  expect(log).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(log).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith("collection_milestones", { closed: 2, daily_limit: 1 });
});

test("only successful auth handoffs classify first confirmation, login or unknown", () => {
  const first = "2026-01-01T00:00:00Z";
  noteCollectionLogin({ email_confirmed_at: first, last_sign_in_at: first });
  expect(takeCollectionLogin()).toBe("new_account");
  expect(takeCollectionLogin()).toBe("account_opened");
  noteCollectionLogin({ email_confirmed_at: first, last_sign_in_at: "2026-02-01T00:00:00Z" });
  expect(takeCollectionLogin()).toBe("login");
  noteCollectionLogin();
  expect(takeCollectionLogin()).toBe("signed_in");
  vi.useFakeTimers();
  noteCollectionLogin();
  vi.advanceTimersByTime(120_001);
  expect(takeCollectionLogin()).toBe("account_opened");
});
