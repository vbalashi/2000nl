import { beforeEach, expect, test, vi } from "vitest";
import { clearGuestTranslation, guestTranslationIntent, prepareGuestTranslation, readGuestTranslationLanguage,
  saveGuestTranslationLanguage } from "@/lib/guest/translationPreference";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

test("only the tab signing into the selected publication can hand off the confirmed language", () => {
  saveGuestTranslationLanguage("ru");
  expect(guestTranslationIntent("market")).toBeUndefined();
  prepareGuestTranslation("market");
  expect(guestTranslationIntent("market")).toEqual({slug:"market",language:"ru"});
  expect(guestTranslationIntent("doctor")).toBeUndefined();
  expect(guestTranslationIntent()).toBeUndefined();
  sessionStorage.clear();
  expect(readGuestTranslationLanguage()).toBe("ru");
  expect(guestTranslationIntent("market")).toBeUndefined();
});

test("cancel keeps the guest choice and account entry clears it", () => {
  saveGuestTranslationLanguage("fr");
  prepareGuestTranslation("market");
  prepareGuestTranslation();
  expect(guestTranslationIntent("market")).toBeUndefined();
  expect(readGuestTranslationLanguage()).toBe("fr");
  prepareGuestTranslation("market");
  clearGuestTranslation();
  expect(readGuestTranslationLanguage()).toBeNull();
  expect(guestTranslationIntent("market")).toBeUndefined();
});

test("invalid or expired preferences are never offered", () => {
  saveGuestTranslationLanguage("en");
  saveGuestTranslationLanguage("off");
  expect(readGuestTranslationLanguage()).toBe("en");
  prepareGuestTranslation("market");
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86_400_001);
  try {
    expect(guestTranslationIntent("market")).toBeUndefined();
    expect(readGuestTranslationLanguage()).toBeNull();
  } finally { now.mockRestore(); }
});
