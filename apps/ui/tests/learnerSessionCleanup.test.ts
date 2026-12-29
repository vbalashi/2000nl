import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { captureLearnerSessionCleanup } from "@/lib/auth/learnerSessionCleanup";

const key = "sb-example-auth-token";
const session = (id: string, generation = 1) => JSON.stringify({ user: { id }, generation });
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
  localStorage.setItem(key, session("a"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});
test("clears only a stale session belonging to this learner", () => {
  localStorage.setItem("sb-other-auth-token", session("a"));
  captureLearnerSessionCleanup("b")();
  expect(localStorage.getItem(key)).toBe(session("a"));
  captureLearnerSessionCleanup("a")();
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem("sb-other-auth-token")).toBe(session("a"));
});
test.each([session("b"), session("a", 2)])("another sign-in during logout survives (%s)", (replacement) => {
  const cleanup = captureLearnerSessionCleanup("a");
  localStorage.setItem(key, replacement);
  cleanup();
  expect(localStorage.getItem(key)).toBe(replacement);
});
