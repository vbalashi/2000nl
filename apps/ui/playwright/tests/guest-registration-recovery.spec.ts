import { expect, test, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, installSupabaseSession } from "../utils/supabaseTestSession";
import en from "../../locales/en.json";

const slug = "dilum-nl-supermarkt";
const user = { id: "guest-recovery", email: "guest-recovery@2000nl.test" };
test.use({ locale: "en-US", viewport: { width: 360, height: 740 } });

async function returning(page: Page, options: { missingTranslation?: boolean; failOnce?: boolean; exhausted?: boolean }) {
  const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    deferNavigation: true, visualProfile: "answer", userId: user.id,
    settingsOverrides: { preferences: { onboardingLanguage: "en", onboardingCompleted: !options.missingTranslation } },
  });
  await installSupabaseSession(page, buildFakeSupabaseSession(user));
  await page.addInitScript(slug => {
    sessionStorage.setItem("collection:save", JSON.stringify({ slug, until: Date.now() + 60000 }));
  }, slug);
  await page.route("**/api/admission", route => route.fulfill({ json: {
    status: "approved", mode: "open", enabled: false, guestRegistration: { translationAdopted: !options.missingTranslation },
  }}));
  let attempts = 0;
  await page.route("**/api/collections/" + slug, route => {
    if (route.request().method() === "POST") {
      if (++attempts === 1 && options.failOnce) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { saved: 5, skipped: 0 } });
    }
    return route.fulfill({ json: { slug, title: "In de supermarkt", collectionId: "list-attribution",
      language: "nl", count: 39, level: "A1", completed: 5 } });
  });
  let confirmed = false;
  if (options.missingTranslation) {
    await page.route("**/rpc/read_learner_configuration_v1", route => route.fulfill({ json: {
      trainingQuestionReminder: false, learningLanguageChoices: confirmed ? null : [{ code: "nl", paused: false }],
    }}));
    await page.route("**/rpc/complete_initial_language_setup_v1", route => {
      expect(route.request().postDataJSON()).toEqual({ p_language: "nl", p_added: false, p_translation: "en", p_start_tour: false });
      confirmed = true;
      return route.fulfill({ json: "saved" });
    });
  }
  if (options.exhausted) {
    await page.route("**/rpc/get_daily_exercise_allowance", route => route.fulfill({ json: {
      limit: 5, used: 5, remaining: 0, resetsAt: new Date(Date.now() + 3600000).toISOString(),
    }}));
  }
  await page.goto("/collections/" + slug);
  return { requests, confirmed: () => confirmed, attempts: () => attempts, offer: page.getByTestId("guest-tour-offer") };
}

test("a failed import must finish before the offer or a new training session", async ({ page }) => {
  const { requests, attempts, offer } = await returning(page, { failOnce: true });
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.ui.trainingOverview.sourceUnavailable);
  await expect(offer).toHaveCount(0);
  expect(requests.sessionStarts).toHaveLength(0);
  await page.getByRole("button", { name: en.ui.trainingOverview.retry }).click();
  await expect(offer).toBeVisible();
  expect(attempts()).toBe(2);
  await page.keyboard.press("Escape");
  await expect.poll(() => requests.sessionStarts.length).toBe(1);
  await expect(offer).toHaveCount(0);
});

test("only the missing translation is requested before offering a tour", async ({ page }) => {
  const { offer, requests, confirmed } = await returning(page, { missingTranslation: true });
  const translation = page.getByRole("dialog", { name: en.tour.translationTitle });
  await expect(translation).toBeVisible();
  await expect(offer).toHaveCount(0);
  await translation.getByRole("button").last().click();
  await expect(offer).toBeVisible();
  expect(confirmed()).toBe(true);
  expect(requests.sessionStarts).toHaveLength(0);
});

test("no interactive tour or automatic start over the daily limit", async ({ page }) => {
  const { offer, requests } = await returning(page, { exhausted: true });
  await expect(page.getByRole("heading", { name: "In de supermarkt" })).toBeVisible();
  await expect(offer).toHaveCount(0);
  expect(requests.sessionStarts).toHaveLength(0);
});
