import { expect, test } from "@playwright/test";
import ar from "../../locales/ar.json";
import en from "../../locales/en.json";
import nl from "../../locales/nl.json";
import tr from "../../locales/tr.json";

const messages = { ar, en, nl, tr };
const cases = [
  { languages: ["tr-TR"], ui: "tr", suggestion: "tr" },
  { languages: ["ar-EG"], ui: "ar", suggestion: "ar" },
  { languages: ["nl-NL", "en-US"], ui: "nl", suggestion: null },
  { languages: ["en-US"], ui: "en", suggestion: "en" },
  { languages: ["ja-JP"], ui: "en", suggestion: "ja" },
  { languages: ["zz-ZZ"], ui: "en", suggestion: null },
  { languages: ["zz-ZZ", "ar-SA", "tr-TR"], ui: "ar", suggestion: "ar" },
  { languages: ["ja-JP", "tr-TR"], ui: "tr", suggestion: "ja" },
] as const;

for (const { languages, ui, suggestion } of cases) {
  test.describe(languages.join(", "), () => {
    test.use({ locale: languages[0], viewport: { width: 375, height: 740 } });

    test("guest sees localized practice and chooses the translation language only once", async ({ page }) => {
      const copy = messages[ui];
      const direction = ui === "ar" ? "rtl" : "ltr";
      const chosen = suggestion ?? "en";
      if (languages.length > 1 || languages[0] === "zz-ZZ") {
        await page.addInitScript(preferences => {
          Object.defineProperty(navigator, "languages", { get: () => preferences });
        }, languages);
      }
      if (languages[0] === "ar-EG") {
        await page.addInitScript(() => {
          localStorage.setItem("onboarding_language", "tr");
          const observer = new MutationObserver(() => {
            const start = document.querySelector('[data-onboarding="launch"]');
            if (start) {
              document.documentElement.dataset.firstLaunch = start.textContent ?? "";
              observer.disconnect();
            }
          });
          observer.observe(document, { childList: true, subtree: true });
        });
      }
      const translations: string[] = [];
      await page.route("**/api/guest/**", route => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname.endsWith("/media")) {
          const language = searchParams.get("language");
          if (language) translations.push(language);
          return route.fulfill({ json: language ? { definition: "Translation" } : {} });
        }
        const slug = pathname.split("/").pop();
        return route.fulfill({ json: {
          slug, title: slug === "dilum-nl-starter" ? "Dilum 100 NL" : "In de supermarkt",
          language: "nl", level: "A1", count: 25, completed: 0, startedToday: 0, started: 0,
          card: { id: "apple", word: "appel", definition: "Een vrucht.", example: null },
        } });
      });

      await page.goto("/");
      const intro = page.getByRole("complementary", { name: copy.tour.startTitle });
      await expect(intro).toContainText(copy.tour.revealBody, { timeout: 15000 });
      await expect(intro).toHaveCSS("direction", direction);
      if (languages[0] === "ar-EG") {
        await expect(page.locator("html")).toHaveAttribute("data-first-launch", copy.ui.trainingOverview.start);
      }
      const start = page.getByRole("button", { name: copy.ui.trainingOverview.start, exact: true });
      await start.click();
      const picker = page.getByTestId("guest-translation-dialog");
      await expect(picker).toHaveAttribute("lang", ui);
      await expect(picker).toHaveAttribute("dir", direction);
      if (suggestion) {
        await expect(picker.getByRole("heading")).toHaveText(copy.features.guestCollection.translationLanguagePrompt);
        await picker.getByRole("button", { name: copy.common.done, exact: true }).click();
      } else {
        await expect(picker.getByRole("heading")).toHaveText(copy.features.guestCollection.chooseTranslationLanguage);
        const search = picker.getByRole("searchbox");
        await search.fill("Nederlands");
        await expect(picker.getByRole("button", { name: /Nederlands/ })).toHaveCount(0);
        await search.fill("English");
        await picker.getByRole("button", { name: /English/ }).first().click();
      }
      const languageButton = page.getByTestId("guest-translation-language");
      await expect(languageButton).toHaveText(chosen);
      await page.locator('[data-onboarding="reveal"]').click();
      await expect.poll(() => translations).toContain(chosen);
      await page.goto("/collections/dilum-nl-supermarkt");
      await expect(start).toBeVisible({ timeout: 15000 });
      await expect(intro).toHaveCount(0);
      await start.click();
      await expect(languageButton).toHaveText(chosen);
      await expect(picker).toHaveCount(0);
    });
  });
}
