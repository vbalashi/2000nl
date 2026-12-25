import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { GuestInterfaceLanguageBoundary } from "@/lib/i18n/GuestInterfaceLanguageBoundary";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";

vi.mock("@/lib/i18n/clientSnapshot", () => ({
  initializeInterfaceSnapshot: vi.fn(),
  ensureInterfaceLanguage: vi.fn(),
}));

function CurrentLanguage() {
  return <span>{useInterfaceLanguage()}</span>;
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test.each([
  { locales: ["ar-EG", "ru-RU"], language: "ar", direction: "rtl" },
  { locales: ["nl-BE"], language: "nl", direction: "ltr" },
  { locales: ["zz-ZZ", "sv-SE"], language: "en", direction: "ltr" },
  { locales: ["zz-ZZ", "it-IT"], language: "it", direction: "ltr" },
  { locales: ["pl-PL"], language: "pl", direction: "ltr" },
  { locales: ["pt-PT"], language: "pt", direction: "ltr" },
])("guest with device preferences $locales uses $language and $direction", async ({ locales, language, direction }) => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(locales);
  localStorage.setItem("onboarding_language", "fr");
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <>
          <CurrentLanguage />
          <GuestInterfaceLanguageBoundary>
            <CurrentLanguage />
          </GuestInterfaceLanguageBoundary>
        </>,
      );
    });
    expect(container.firstElementChild?.textContent).toBe("fr");
    const guest = container.querySelector("[lang]");
    expect(guest?.textContent).toBe(language);
    expect(guest?.getAttribute("lang")).toBe(language);
    expect(guest?.getAttribute("dir")).toBe(direction);
    expect(localStorage.getItem("onboarding_language")).toBe("fr");
  } finally {
    await act(async () => root.unmount());
  }
});
