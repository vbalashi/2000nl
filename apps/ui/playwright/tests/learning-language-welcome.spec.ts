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
  await page.route("**/rest/v1/rpc/save_onboarding_preferences_v1", route => route.fulfill({
    status: 503, json: { message: "temporarily unavailable" },
  }), { times: 1 });
  const choice = page.getByRole("dialog", { name: "Which languages do you want to learn?" });
  await choice.getByRole("checkbox", { name: "German", exact: true }).locator("..").click();
  await choice.getByRole("button", { name: "Interface language" }).click();
  await page.getByRole("menuitemradio", { name: "Русский" }).click();
  await expect(choice.getByRole("alert")).toContainText("Try again");
  await choice.getByRole("button", { name: "Retry" }).click();
  const translated = page.getByRole("dialog", { name: "Какие языки вы хотите изучать?" });
  await expect(translated.getByRole("checkbox", { name: "Немецкий", exact: true })).toBeChecked();
  await expect(translated.getByRole("button", { name: "Язык интерфейса" })).toContainText("Русский");
});

test("language help lists published starter packs from welcome and Settings", async ({ page }) => {
  let confirmed = false;
  await setupFirstRun(page, () => confirmed);
  await page.route("**/rest/v1/rpc/get_available_word_lists", route => {
    const { p_language_code, p_list_type } = route.request().postDataJSON();
    if (p_language_code !== null || p_list_type !== "curated") return route.fallback();
    const curated = (id: string, language_code: string, is_starter: boolean) => ({
      id, language_code, is_starter, name: "Dilum 100", word_list_items: [{ count: 100 }],
    });
    return route.fulfill({ json: [
      curated("starter-nl", "nl", true), curated("starter-de", "de", true),
      curated("starter-de-duplicate", "de", true), curated("ordinary-it", "it", false),
    ] });
  });
  await page.route("**/rest/v1/rpc/choose_initial_learning_languages_v2", route => {
    confirmed = true;
    return route.fulfill({ json: "saved" });
  });
  await page.goto("/");

  const choice = page.getByRole("dialog", { name: "Which languages do you want to learn?" });
  await choice.getByRole("button", { name: "Add another language" }).click();
  const picker = page.getByRole("dialog", { name: "Add another language" });
  await picker.getByRole("textbox", { name: "Search languages" }).fill("Italian");
  await picker.getByRole("button", { name: /^Italian(?: Italiano)? it$/i }).click();
  await choice.getByRole("button", { name: "Continue" }).click();

  const welcome = page.getByRole("dialog", { name: "Welcome to 2000NL!" });
  const helpName = "Which languages are available?";
  const help = page.getByRole("dialog", { name: helpName });
  await welcome.getByRole("button", { name: helpName }).click();
  await expect(help.getByRole("listitem")).toHaveText(["Dutch", "German"]);
  await help.getByRole("button", { name: "Close" }).click();
  await expect(welcome.getByRole("button", { name: helpName })).toBeFocused();
  await welcome.getByRole("button", { name: "Learning languages" }).click();
  await page.getByRole("button", { name: helpName }).click();
  await expect(help.getByRole("listitem")).toHaveText(["Dutch", "German"]);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test(`six fixed slots and the catalog route to Library at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    let confirmed = false;
    await setupFirstRun(page, () => confirmed);
    await page.route("**/rest/v1/rpc/choose_initial_learning_languages_v2", route => {
      confirmed = true;
      return route.fulfill({ json: "saved" });
    });
    await page.goto("/");

    const welcome = page.getByRole("dialog", { name: "Which languages do you want to learn?" });
    await expect(welcome).toBeVisible({ timeout: 15_000 });
    await expect(welcome.getByRole("checkbox", { name: "Dutch", exact: true })).toBeChecked();
    await page.evaluate(() => document.fonts.ready);
    const initialBounds = await welcome.boundingBox();
    expect(initialBounds).not.toBeNull();
    await expect(welcome.getByRole("button", { name: "Dutch Change" })).toBeVisible();
    for (const name of ["English", "German", "Spanish", "French"]) {
      await welcome.getByRole("checkbox", { name, exact: true }).locator("..").click();
      expect(await welcome.boundingBox()).toEqual(initialBounds);
    }
    await expect(welcome.getByRole("button", { name: "English Change" })).toBeVisible();
    await welcome.getByRole("button", { name: "Add another language" }).click();
    const picker = page.getByRole("dialog", { name: "Add another language" });
    await picker.getByRole("textbox", { name: "Search languages" }).fill("Italian");
    await picker.getByRole("button", { name: /^Italian(?: Italiano)? it$/i }).click();
    await expect(welcome.getByRole("checkbox", { checked: true })).toHaveCount(6);
    await expect(welcome.getByRole("button", { name: "Add another language" })).toHaveCount(0);
    expect(await welcome.boundingBox()).toEqual(initialBounds);
    await welcome.getByRole("button", { name: "English Change" }).click();
    await page.getByRole("menuitemradio", { name: "Italian", exact: true }).click();
    await expect(welcome.getByRole("button", { name: "Italian Change" })).toBeVisible();
    expect(await welcome.boundingBox()).toEqual(initialBounds);
    await welcome.getByRole("checkbox", { name: "Italian", exact: true }).locator("..").click();
    await expect(welcome.getByRole("button", { name: "English Change" })).toBeVisible();
    expect(await welcome.boundingBox()).toEqual(initialBounds);
    await welcome.getByRole("button", { name: "Add another language" }).click();
    await picker.getByRole("textbox", { name: "Search languages" }).fill("Italian");
    await picker.getByRole("button", { name: /^Italian(?: Italiano)? it$/i }).click();
    await welcome.getByRole("button", { name: "English Change" }).click();
    await page.getByRole("menuitemradio", { name: "Italian", exact: true }).click();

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
    await expect(introduction).toContainText("There is no starter training for this language yet.");
    await expect(introduction.getByRole("button", { name: "Learning languages" })).toBeVisible();
    await introduction.getByRole("button", { name: "Library" }).click();
    await expect(page.getByRole("button", { name: "Library", exact: true }).first())
      .toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Choose your interface language" })).toHaveCount(0);
  });
}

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
