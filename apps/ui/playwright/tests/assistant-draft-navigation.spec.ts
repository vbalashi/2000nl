import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test("A late draft can be opened manually after leaving the original screen", async ({ page }) => {
  const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
  const draft = { word: "zandbank", definition: "Een ondiepe plek in zee.", kind: "word",
    article: "de", partOfSpeech: "zn", fields: [] };
  let releaseReply!: () => void;
  const replyHeld = new Promise<void>(resolve => { releaseReply = resolve; });
  await page.setViewportSize({ width: 1240, height: 900 });
  await page.route("**/api/library/card-assistant", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
    await replyHeld;
    return route.fulfill({ json: {
      mode: "provider", message: "Draft ready.", suggestions: [], editorDraft: draft,
    } });
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    userId, visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const panel = page.locator("#global-assistant-panel");
  await page.locator('[data-tour="global-assistant"]:visible').click();
  const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
  await composer.fill("Create a card for zandbank");
  const started = page.waitForRequest(request => request.url().endsWith("/api/library/card-assistant") &&
    request.method() === "POST");
  try {
    await composer.press("Enter");
    await started;
    await page.locator('[data-tour="settings-button"]').click();
    await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  } finally {
    releaseReply();
  }

  const manualOpen = panel.getByRole("button", { name: "Go to draft · zandbank" });
  await expect(manualOpen).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  const save = page.getByRole("button", { name: "Save meaning", exact: true });
  await expect(save).toHaveCount(0);
  await manualOpen.click();
  await expect(save).toBeVisible();
});
