import { expect, test, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, installSupabaseSession } from "../utils/supabaseTestSession";

const offered = ["nl", "en", "de", "es", "fr"].map(code => ({ code, paused: code !== "nl" }));

const learner = { id: "learning-language-welcome-user", email: "welcome@2000nl.test" };

async function setupFirstRun(page: Page, saved: () => boolean) {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    deferNavigation: true,
    userId: learner.id,
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingLanguage: "en", onboardingCompleted: false } },
  });
  await installSupabaseSession(page, buildFakeSupabaseSession(learner));
  await page.route("**/rest/v1/rpc/read_learner_configuration_v1", route => route.fulfill({
    json: { trainingQuestionReminder: false, learningLanguageChoices: saved() ? null : offered },
  }));
}

test("the interface language can change before the learning language is saved", async ({ page }) => {
  await setupFirstRun(page, () => false);
  await page.goto("/");
  const choice = page.getByRole("dialog", { name: "Which languages do you want to learn?" });
  await choice.getByRole("checkbox", { name: "German", exact: true }).locator("..").click();
  await choice.getByRole("combobox", { name: "Interface language" }).selectOption("ru");
  const translated = page.getByRole("dialog", { name: "Какие языки вы хотите изучать?" });
  await expect(translated.getByRole("checkbox", { name: "Немецкий", exact: true })).toBeChecked();
  await expect(translated.getByRole("combobox", { name: "Язык интерфейса" })).toHaveValue("ru");
});

test("six languages fit and a catalog-only language goes through welcome to Library", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let confirmed = false;
  await setupFirstRun(page, () => confirmed);
  await page.route("**/rest/v1/rpc/choose_initial_learning_languages_v2", route => {
    confirmed = true;
    return route.fulfill({ json: "saved" });
  });
  await page.goto("/");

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
  const introduction = page.getByRole("dialog", { name: "Welcome to 2000NL!" });
  await expect(introduction).toBeVisible();
  await introduction.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Library", exact: true }).first())
    .toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Choose your interface language" })).toHaveCount(0);
});

test("starter guide waits for a successful save and the welcome", async ({ page }) => {
  let confirmed = false;
  await setupFirstRun(page, () => confirmed);
  let attempts = 0;
  await page.route("**/rest/v1/rpc/choose_initial_learning_languages_v1", route => {
    expect(route.request().postDataJSON()).toEqual({ p_languages: ["nl"] });
    if (++attempts === 1) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
    confirmed = true;
    return route.fulfill({ json: "saved" });
  });
  await page.goto("/");

  const languageChoice = page.getByRole("dialog", { name: "Which languages do you want to learn?" });
  const introduction = page.getByRole("dialog", { name: "Welcome to 2000NL!" });
  const guide = page.getByRole("heading", { name: "Choose your interface language" });
  const confirm = languageChoice.getByRole("button", { name: "Continue" });
  await expect(languageChoice).toBeVisible();
  await expect(introduction).toHaveCount(0);
  await expect(guide).toHaveCount(0);

  await confirm.click();
  await expect(languageChoice.getByRole("alert")).toBeVisible();
  await expect(languageChoice.getByRole("checkbox", { name: "Dutch", exact: true })).toBeChecked();
  await expect(introduction).toHaveCount(0);
  await expect(guide).toHaveCount(0);

  await confirm.click();
  await expect(languageChoice).toHaveCount(0);
  await expect(introduction).toBeVisible();
  await expect(guide).toHaveCount(0);
  await introduction.getByRole("button", { name: "Continue" }).click();
  await expect(guide).toBeVisible();
});
