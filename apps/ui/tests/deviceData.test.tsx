import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { acknowledgeStarterLanguage, announceStarterLanguageSelection } from "@/lib/training/setups/starterSelection";
import { removeDeviceData } from "@/lib/auth/deviceData";
import { RemoveDeviceData } from "@/components/practice/settings/RemoveDeviceData";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";

const session = vi.hoisted(() => vi.fn());
vi.mock("@/lib/training/setups/client", () => ({ initializeStarterTraining: vi.fn() }));
vi.mock("@/lib/auth/browserSession", () => ({ readBrowserSessionBeforeDeadline: session }));

const copy = getInterfaceCatalog("en").features.deviceData;
const signOut = vi.fn();
const gradeKey = "2000nl.training.pending-grade:learner";
const chatKey = "2000nl.last-search-chat.v1.learner";
const sessionKey = "2000nl:training-session:learner";
const user = (id = "learner") => ({ data: { session: { user: { id } } } });
const remove = () => removeDeviceData("learner", () => true, signOut);

type Row = { leaseUntil?: number; principalId: string; reportId: string; status: string; expiresAt: number };
const report: Row = { principalId: "learner", reportId: "one", status: "queued", expiresAt: Date.now() + 60_000 };
const reports = new Map<string, Row>();
// Exercise the real read/write transaction callbacks with an isolated, in-memory store.
function mockReports() {
  const request = {} as IDBOpenDBRequest;
  const read = {} as IDBRequest<Row[]>;
  const store = { getAll: () => read, delete: (id: string) => reports.delete(id) };
  const tx = { objectStore: () => store } as unknown as IDBTransaction;
  Object.assign(request, { result: { transaction: () => tx, close: vi.fn() } });
  vi.stubGlobal("indexedDB", { open: () => {
    queueMicrotask(() => {
      request.onsuccess?.(new Event("success"));
      queueMicrotask(() => {
        Object.assign(read, { result: Array.from(reports.values()) });
        read.onsuccess?.(new Event("success"));
        tx.oncomplete?.(new Event("complete"));
      });
    });
    return request;
  } });
}

beforeEach(() => {
  session.mockResolvedValue(user());
  signOut.mockImplementation(() => { session.mockResolvedValue({ data: { session: null } }); });
  mockReports();
  localStorage.setItem(chatKey, "{}");
  localStorage.setItem(sessionKey, "{}");
});
afterEach(() => {
  reports.clear();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

test("clears only confirmed account records, terminal reports and settled receipts", async () => {
  const selected = "2000nl:last-selected-training:learner";
  const guestDecision = "2000nl:guest-registration:v1:dismissed:learner";
  localStorage.setItem(guestDecision, "1");
  const draft = '2000nl.personal-card-drafts.v1.["learner","nl"]';
  const keep = [selected + "2:en", guestDecision + "2", chatKey + "2", sessionKey + "2", gradeKey + "2", "sb-other-auth-token", "unrelated"];
  for (const key of keep) localStorage.setItem(key, "untouched");
  for (const key of [gradeKey, gradeKey + ":idiom", gradeKey + ":translation"])
    localStorage.setItem(key, JSON.stringify({ pending: [], settled: [{}] }));
  localStorage.setItem(selected, "training");
  localStorage.setItem(selected + ":en", "english-training");
  sessionStorage.setItem(draft, JSON.stringify([{ word: "word" }]));
  sessionStorage.setItem(draft.replace("learner", "learner2"), "untouched");
  reports.set("one", { ...report, status: "rejected" });
  reports.set("two", { ...report, reportId: "two", principalId: "other" });
  reports.set("old", { ...report, reportId: "old", expiresAt: 1 });
  expect(await remove()).toBe("removed");
  expect([...reports.keys()]).toEqual(["two"]);
  expect(signOut).toHaveBeenCalledOnce();
  for (const key of [chatKey, sessionKey, selected, selected + ":en", guestDecision, gradeKey, gradeKey + ":idiom", gradeKey + ":translation"])
    expect(localStorage.getItem(key)).toBeNull();
  for (const key of keep) expect(localStorage.getItem(key)).toBe("untouched");
  expect(sessionStorage.getItem(draft)).toBeNull();
  expect(sessionStorage.getItem(draft.replace("learner", "learner2"))).toBe("untouched");
});

test.each(["", ":idiom", ":translation"])("preserves undelivered grades and refuses removal for %s", async lane => {
  const pending = JSON.stringify({ pending: [{}], settled: [] });
  localStorage.setItem(gradeKey + lane, pending);
  expect(await remove()).toBe("pending");
  expect(localStorage.getItem(gradeKey + lane)).toBe(pending);
  expect(localStorage.getItem(chatKey)).toBe("{}");
  expect(signOut).not.toHaveBeenCalled();
});

test.each(["queued", "sending", "retry_wait"])("protects %s reports", async status => {
  reports.set("one", { ...report, status });
  expect(await remove()).toBe("pending");
  expect(reports.has("one")).toBe(true);
  expect(localStorage.getItem(sessionKey)).toBe("{}");
  expect(signOut).not.toHaveBeenCalled();
});

test("preserves an active report lease even when the report has expired", async () => {
  reports.set("one", { ...report, status: "sending", expiresAt: 1, leaseUntil: Date.now() + 30_000 });
  expect(await remove()).toBe("pending");
  expect(reports.has("one")).toBe(true);
  expect(signOut).not.toHaveBeenCalled();
});

test.each([
  ["2000nl.pending-label-share.v1.learner.list", "{}"],
  ["2000nl.pending-label-create.v1.learner.home", "{}"],
  ["2000nl.starter-language-queue.v1.learner", '["nl"]'],
  ["2000nl.own-note-draft.v1.learner.entry", '{"userId":"learner","sent":true}'],
  ['2000nl.personal-card-drafts.v1.["learner","nl"]', '[{"pending":{}}]'],
  ["words-known-confirm:learner", "{}"],
])("leaves unresolved writes in %s intact", async (key, value) => {
  sessionStorage.setItem(key, value);
  expect(await remove()).toBe("pending");
  expect(sessionStorage.getItem(key)).toBe(value);
  expect(localStorage.getItem(chatKey)).toBe("{}");
  expect(signOut).not.toHaveBeenCalled();
});

test("protects the in-memory starter language queue even when the storage write was lost", async () => {
  announceStarterLanguageSelection("learner", "nl");
  sessionStorage.removeItem("2000nl.starter-language-queue.v1.learner");
  try {
    expect(await remove()).toBe("pending");
    expect(localStorage.getItem(chatKey)).toBe("{}");
    expect(signOut).not.toHaveBeenCalled();
  } finally { acknowledgeStarterLanguage("learner", "nl"); }
});

test("other accounts' pending label and starter language changes remain untouched", async () => {
  const keys = ["2000nl.pending-label-create.v1.learner2.home", "2000nl.starter-language-queue.v1.learner2"];
  keys.forEach(key => sessionStorage.setItem(key, "untouched"));
  expect(await remove()).toBe("removed");
  keys.forEach(key => expect(sessionStorage.getItem(key)).toBe("untouched"));
});

test.each([
  ["person@example.invalid", true, null],
  ["person@example.invalid", false, "person@example.invalid"],
  ["Person@example.invalid", true, "Person@example.invalid"],
  ["other@example.invalid", true, "other@example.invalid"],
])("only removes a verified exact OTP hint match (%s, verified=%s)", async (hint, verified, remaining) => {
  session.mockResolvedValue({ data: { session: { user: {
    id: "learner", email: "person@example.invalid", email_confirmed_at: verified ? "2026-01-01" : undefined,
  } } } });
  localStorage.setItem("auth:pendingOtpEmail", hint);
  expect(await remove()).toBe("removed");
  expect(localStorage.getItem("auth:pendingOtpEmail")).toBe(remaining);
});

test.each(["learner", "other"])("does not claim success or retry logout if a session remains for %s", async owner => {
  signOut.mockImplementationOnce(() => { session.mockResolvedValue(user(owner)); });
  expect(await remove()).toBe("failed");
  expect(signOut).toHaveBeenCalledOnce();
});

test("a concurrent grade blocks clearing, a changed owner cancels it", async () => {
  vi.stubGlobal("navigator", { locks: { request: (_key: string, _opts: unknown, run: (lock: null) => void) => run(null) } });
  expect(await remove()).toBe("pending");
  vi.unstubAllGlobals();
  mockReports();
  session.mockResolvedValueOnce(user()).mockResolvedValueOnce(user("other"));
  expect(await remove()).toBe("failed");
  expect(localStorage.getItem(chatKey)).toBe("{}");
  expect(signOut).not.toHaveBeenCalled();
});

test("storage failure is surfaced without logging out", async () => {
  vi.stubGlobal("indexedDB", undefined);
  expect(await remove()).toBe("failed");
  expect(localStorage.getItem(sessionKey)).toBe("{}");
  expect(signOut).not.toHaveBeenCalled();
});

test("confirmation is required and cancellation leaves records intact", async () => {
  const props = { language: "en" as const, userId: "learner", onSignOut: signOut };
  const { rerender } = render(<RemoveDeviceData {...props} unsaved />);
  fireEvent.click(screen.getByText(copy.title));
  expect(screen.getByRole("alert")).toHaveTextContent(copy.pending);
  expect(screen.getByRole("button", { name: copy.remove })).toBeDisabled();
  fireEvent.click(screen.getByText(copy.cancel));
  expect(session).not.toHaveBeenCalled();
  rerender(<RemoveDeviceData {...props} unsaved={false} />);
  fireEvent.click(screen.getByText(copy.title));
  fireEvent.click(screen.getByText(copy.remove));
  await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  expect(localStorage.getItem(chatKey)).toBeNull();
});
