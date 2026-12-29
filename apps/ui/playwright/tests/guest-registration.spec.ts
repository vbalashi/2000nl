import { expect, test, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession } from "../utils/supabaseTestSession";
import en from "../../locales/en.json";
import tr from "../../locales/tr.json";
import ar from "../../locales/ar.json";
import nl from "../../locales/nl.json";

const messages = { en, tr, ar, nl };
const principal = { id: "training-attribution-user", email: "test@2000nl.test" };
const starter = "dilum-nl-starter";
const market = "dilum-nl-supermarkt";

test.use({ locale: "en-US", viewport: { width: 390, height: 844 } });

async function saveAfterFive(
  page: Page, slug: string, registered: boolean,
  ui: keyof typeof messages = "en", translationLanguage: string = ui === "nl" ? "en" : ui,
) {
  const copy = messages[ui];
  const { guestCollection, auth } = copy.features;
  const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    deferNavigation: true, visualProfile: "answer",
    settingsOverrides: {
      translation_lang: translationLanguage,
      preferences: { onboardingCompleted: true, onboardingLanguage: registered ? undefined : "en", onboardingInitialLanguagesChosen: false },
    },
    sessionPlannedTotal: 15,
  });
  const topic = { slug, title: slug === starter ? "Dilum 100 NL" : "In de supermarkt", count: 39, language: "nl", level: "A1" };
  const writes: number[] = [];
  const claims: string[] = [];
  const admissions: Record<string, string>[] = [];
  await page.route("**/api/guest/**", async route => {
    const req = route.request();
    if (new URL(req.url()).pathname !== "/api/guest/" + slug) return route.fulfill({ json: {} });
    if (req.method() === "POST") writes.push(req.postDataJSON().step);
    const completed = writes.length;
    return route.fulfill({ json: {
      ...topic, collections: [topic], completed, started: completed, startedToday: completed,
      card: { id: "guest-" + completed, word: "woord" + (completed + 1), definition: "voorbeeld", example: null },
    } });
  });
  await page.route("**/auth/v1/otp**", route => route.fulfill({ json: {} }));
  await page.route("**/auth/v1/verify**", route => route.fulfill({ json: buildFakeSupabaseSession(principal) }));
  await page.route("**/api/admission", async route => {
    admissions.push(route.request().headers());
    return route.fulfill({ json: {
      enabled: false, status: "approved", mode: "open",
      guestRegistration: registered && admissions.length === 1 ? { translationAdopted: true } : undefined,
    } });
  });
  await page.route("**/api/collections/" + slug, async route => {
    if (route.request().method() === "POST") {
      claims.push(slug);
      return route.fulfill({ json: { saved: 5, skipped: 0 } });
    }
    return route.fulfill({ json: { ...topic, collectionId: "list-attribution", completed: claims.length ? 0 : writes.length } });
  });
  await page.goto(slug === starter ? "/" : "/collections/" + slug);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button(copy.ui.trainingOverview.start).click({ timeout: 20000 });
  const translation = page.getByTestId("guest-translation-dialog");
  if (ui === "nl") {
    await translation.getByRole("searchbox").fill("en");
    await translation.getByRole("button", { name: /^(Engels )?English$/ }).click();
  } else {
    await translation.getByRole("button", { name: copy.common.done, exact: true }).click();
  }
  for (let step = 1; step <= 5; step++) {
    await expect(page.getByRole("heading", { name: "woord" + step })).toBeVisible();
    await page.locator('[data-onboarding="reveal"]').click();
    await page.locator('[data-onboarding="learn"]').click();
  }
  await expect(page.getByRole("heading", { name: guestCollection.prompt })).toBeVisible();
  expect(writes).toEqual([1, 2, 3, 4, 5]);
  await button(guestCollection.save).click();
  await page.locator('input[type="email"]').fill(principal.email);
  await button(auth.submitButton).click();
  await page.locator('input[autocomplete="one-time-code"]').fill("12345678");
  await button(guestCollection.save).click();
  await expect.poll(() => claims).toEqual([slug]);
  expect(admissions[0]).toMatchObject({ "x-guest-collection": slug, "x-guest-translation": translationLanguage });
  return { requests, claims };
}

const resumeRequest = expect.objectContaining({
  p_list_type: "curated", p_list_id: "list-attribution", p_card_filter: "new", p_card_type_ids: ["word-to-definition"],
});

test("existing account continues after the fifth guest card without a registration tour", async ({ page }) => {
  const { requests, claims } = await saveAfterFive(page, market, false);
  await expect(page.getByRole("heading", { name: "bank" })).toBeVisible();
  await expect(page.getByTestId("guest-tour-offer")).toHaveCount(0);
  expect(claims).toEqual([market]);
  expect(requests.sessionStarts).toEqual([resumeRequest]);
});

for (const [locale, ui, slug] of [
  ["en-US", "en", starter], ["ar-EG", "ar", market], ["tr-TR", "tr", starter], ["nl-NL", "nl", market],
  ["ja-JP", "en", market],
] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test("new learner can continue the saved collection without repeating language setup", async ({ page }) => {
      const copy = messages[ui];
      if (ui === "tr") await page.addInitScript(() => localStorage.setItem("onboarding_language", "ru"));
      const { requests, claims } = await saveAfterFive(page, slug, true, ui, locale === "ja-JP" ? "ja" : undefined);
      const offer = page.getByTestId("guest-tour-offer");
      await expect(offer.getByRole("heading")).toHaveText(copy.tour.guestOfferTitle);
      await expect(offer).toHaveCSS("direction", ui === "ar" ? "rtl" : "ltr");
      if (ui === "en" || ui === "ar") {
        await page.reload();
        await expect(offer.getByRole("heading")).toHaveText(copy.tour.guestOfferTitle);
      }
      expect(requests.sessionStarts).toHaveLength(0);
      await offer.getByRole("button", { name: copy.ui.trainingOverview.continue, exact: true }).click();
      await expect(page.getByRole("heading", { name: "bank" })).toBeVisible();
      await expect(offer).toHaveCount(0);
      expect(requests.sessionStarts).toEqual([resumeRequest]);
      await page.reload();
      await expect(page.locator('[data-onboarding="launch"], [data-testid="training-sense-card-stage"]').first()).toBeVisible();
      await expect(offer).toHaveCount(0);
      expect(claims).toEqual([slug]);
      expect(requests.sessionStarts).toHaveLength(1);
    });
  });
}

test("a new learner can start the full tour on the same collection without repeating language setup", async ({ page }) => {
  const { requests, claims } = await saveAfterFive(page, market, true);
  const offer = page.getByTestId("guest-tour-offer");
  await offer.getByRole("button", { name: en.tour.guestOfferStart }).click();
  await expect(offer).toHaveCount(0);
  const guide = page.locator('[data-training-hotkeys-suspended="true"]');
  await expect(guide.getByRole("heading")).toHaveText(en.tour.returnTrainingTitle);
  expect(requests.sessionStarts).toHaveLength(0);
  await page.locator('[data-onboarding="nav-training"]:visible').click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.startTitle);
  await page.locator('[data-onboarding="launch"]').click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.wordTitle);
  await expect(page.getByRole("heading", { name: "bank" })).toBeVisible();
  expect(claims).toEqual([market]);
  expect(requests.sessionStarts).toEqual([resumeRequest]);
  const next = guide.getByRole("button", { name: en.tour.continue, exact: true });
  await next.click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.revealTitle);
  await page.locator('[data-onboarding="reveal"]').click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.answerTitle);
  await next.click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.liveLearnTitle);
  await page.locator('[data-onboarding="learn"], [data-testid="training-review-grid"] button').first().click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.exitTitle);
  await page.locator('[data-onboarding="session-close"]').click();
  await expect(guide.getByRole("heading")).toHaveText(en.tour.basicDoneTitle);
  await guide.getByRole("button", { name: en.tour.done, exact: true }).click();
  await expect(guide).toHaveCount(0);
  const resume = page.getByRole("button", { name: en.ui.trainingOverview.continue, exact: true });
  await expect(resume).toBeVisible();
  await expect(page.getByRole("heading", { name: "In de supermarkt" })).toBeVisible();
  await resume.click();
  await expect(page.getByTestId("training-sense-card-stage")).toBeVisible();
  await expect(offer).toHaveCount(0);
  expect(requests.sessionStarts).toHaveLength(1);
  expect(requests.progressActions).toHaveLength(1);
});
