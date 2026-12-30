import {test, expect} from "@playwright/test";
import {setupAuthenticatedTrainingAttributionPage} from "../support/trainingAttributionHarness";

for (const [primary, secondary] of [["nl","en"], ["en","nl"], ["nl",null]] as const) {
  test(`@pilot Dutch training with ${primary} and ${secondary}`, async ({page}) => {
    const targets: (string | null)[] = [];
    page.on("request", request => {
      if (request.method() === "POST" && request.postData()?.includes("translationTargetLanguageCode")) {
        targets.push(request.postDataJSON().translationTargetLanguageCode);
      }
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer",
      settingsOverrides: {
        translation_lang: primary, secondary_translation_lang: secondary,
        preferences: {onboardingCompleted: true, onboardingLanguage: "en"},
      },
      transformLookupGroup: group => secondary ? group : ({
        ...group, entries: group.entries.map(entry => entry.kind !== "sense-card" ? entry : {
          ...entry, translation: null, contentNodes: entry.contentNodes.map(node => ({...node, translations: []})),
        }),
      }),
    });
    await page.getByRole("button", {name: "Start training", exact: true}).click();
    const stage = page.getByTestId("training-sense-card-stage");
    await stage.getByRole("button", {name: "Show answer"}).click();
    if (secondary) {
      await expect(stage.getByTestId("bilingual-definition")).toBeVisible();
      await stage.getByRole("button", {name: /· en$/i}).click();
    } else {
      await expect(stage.getByRole("button", {name: "Good", exact: true})).toBeVisible();
      await expect(stage.getByRole("button", {name: /Translate|Translation is off/})).toHaveCount(0);
    }
    await expect(stage.locator('[data-translation-language="nl"]')).toHaveCount(0);
    expect(targets).toContain(secondary ? "en" : null);
    expect(targets).not.toContain("nl");
  });
}
