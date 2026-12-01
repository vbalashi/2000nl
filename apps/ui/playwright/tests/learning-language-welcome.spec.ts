import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const offered = ["nl", "en", "de", "es", "fr"].map(code => ({ code, paused: code !== "nl" }));

test("six languages fit the mobile welcome and the catalog start is saved first", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false,
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingLanguage: "en", onboardingCompleted: false } },
  });
  let confirmed = false;
  await page.route("**/rest/v1/rpc/read_learner_configuration_v1", route => route.fulfill({
    json: { trainingQuestionReminder: false, learningLanguageChoices: confirmed ? null : offered },
  }));
  await page.route("**/rest/v1/rpc/choose_initial_learning_languages_v2", route => {
    confirmed = true;
    return route.fulfill({ json: "saved" });
  });
  await page.reload();

  const welcome = page.getByRole("dialog", { name: "Which languages do you want to learn?" });
  await expect(welcome.getByRole("checkbox", { name: "Dutch", exact: true })).toBeChecked();
  await expect(welcome.getByRole("radio")).toHaveCount(0);
  for (const name of ["English", "German", "Spanish", "French"]) {
    await welcome.getByRole("checkbox", { name, exact: true }).locator("..").click();
  }
  await welcome.getByRole("button", { name: "Add another language" }).click();
  const picker = page.getByRole("dialog", { name: "Add another language" });
  await picker.getByRole("textbox", { name: "Search languages" }).fill("Italian");
  await picker.getByRole("button", { name: /^Italian(?: Italiano)? it$/i }).click();
  await expect(welcome.getByRole("checkbox", { checked: true })).toHaveCount(6);
  await expect(welcome.getByRole("radio")).toHaveCount(6);
  await welcome.getByRole("radio", { name: "Italian", exact: true }).check();

  const metrics = await welcome.evaluate(dialog => {
    const next = dialog.querySelector("button[type=submit]")!;
    return {
      horizontalOverflow: dialog.scrollWidth - dialog.clientWidth,
      verticalOverflow: dialog.scrollHeight - dialog.clientHeight,
      nextBottom: next.getBoundingClientRect().bottom,
      viewportBottom: window.innerHeight,
    };
  });
  expect(metrics.horizontalOverflow).toBe(0);
  expect(metrics.verticalOverflow).toBe(0);
  expect(metrics.nextBottom).toBeLessThanOrEqual(metrics.viewportBottom);

  const request = page.waitForRequest("**/rest/v1/rpc/choose_initial_learning_languages_v2");
  await welcome.getByRole("button", { name: "Continue" }).click();
  expect((await request).postDataJSON()).toEqual({
    p_languages: ["it", "nl", "en", "de", "es", "fr"],
    p_added_languages: ["it"],
  });
  await expect(welcome).toHaveCount(0);
});
