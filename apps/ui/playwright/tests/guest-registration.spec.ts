import { expect, test, type Page, type Locator } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession } from "../utils/supabaseTestSession";
import { interfaceCatalogs as messages } from "../../lib/i18n/catalogs.generated";
import registry from "../../locales/registry.json";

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
    // The visual fixture defaults to reviews. A resumed guest run requests new cards.
    transformLookupGroup: group => ({
      ...group, entries: group.entries.map(entry => {
        if (entry.kind !== "sense-card") return entry;
        const review = entry.capabilities.find(capability => capability.actionId === "review-card");
        if (!review) throw new Error("Missing practice target");
        return { ...entry, card: null, capabilities: [
          { actionId: "start-learning", elementId: "sense-card.learning.start", messageKey: "senseCard.learning.start", target: review.target },
          ...entry.capabilities.filter(capability => capability.actionId !== "review-card"),
        ] };
      }),
    }),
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
  await page.route("**/api/library/collection-words?*", route => route.fulfill({ json: {
    id: "list-attribution", kind: "editorial", language: topic.language, total: topic.count,
    started: writes.length + requests.progressActions.length, known: 0,
  } }));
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

const widths = [
  { ui: "ar", width: 320, height: 568 },
  { ui: "ar", width: 360, height: 800 },
  ...(Object.keys(registry) as Array<keyof typeof registry>).map(ui => ({ ui, width: 390, height: 844 })),
] as const;

async function checkStep(page: Page, panel: Locator, action: Locator, label: string, subject?: Locator) {
  await expect(action).toBeVisible();
  if (process.env.GUEST_TOUR_SCREENSHOTS) {
    await page.screenshot({path: process.env.GUEST_TOUR_SCREENSHOTS + "/" + label + ".png", animations: "disabled"});
  }
  // A click alone will scroll a clipped popover into view, hiding a broken first impression.
  const layout = await panel.evaluate(element => ({
    height: element.clientHeight, content: element.scrollHeight, width: element.clientWidth, bodyWidth: element.scrollWidth,
  }));
  expect.soft(layout.content, JSON.stringify({ label, layout })).toBeLessThanOrEqual(layout.height + 1);
  expect.soft(layout.bodyWidth, JSON.stringify({ label, layout })).toBeLessThanOrEqual(layout.width + 1);
  await expect.soft(action).toBeInViewport({ ratio: 0.99, timeout: 500 });
  await action.scrollIntoViewIfNeeded();
  await expect.poll(() => action.evaluate(button => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return button.contains(hit);
  }), { message: label + " action must be tappable" }).toBe(true);
  await action.click({ trial: true });
  await expect.poll(() => panel.evaluate(element => {
    const r = element.getBoundingClientRect();
    return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  }), { message: label + " guide fits viewport" }).toBe(true);
  if (subject) {
    await expect(subject).toBeVisible();
    const target = await subject.boundingBox();
    const guide = await panel.boundingBox();
    expect.soft(target && guide && (
      target.y + target.height <= guide.y + 1 || guide.y + guide.height <= target.y + 1 ||
      target.x + target.width <= guide.x + 1 || guide.x + guide.width <= target.x + 1
    ), JSON.stringify({label, target, guide})).toBe(true);
  }
}

for (const {ui, width, height} of widths) {
  test.describe(`full tour ${ui} ${width}x${height}`, () => {
    test.use({
      locale: (registry[ui] as { formatLocale?: string }).formatLocale ?? ui, viewport: {width, height}, isMobile: true, hasTouch: true,
      ...(width === 360 ? {userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"} : {}),
    });
    test("fifth card to full tour and same-session resume", async ({ page }) => {
      const { requests, claims } = await saveAfterFive(page, market, true, ui);
      const copy = messages[ui];
      const offer = page.getByTestId("guest-tour-offer");
      const start = offer.getByRole("button", { name: copy.tour.guestOfferStart });
      const prefix = ui + "-" + width + "-";
      await expect(offer).toHaveCSS("direction", registry[ui].direction);
      await checkStep(page, offer, start, prefix + "0-offer");
      await start.tap();
      await expect(offer).toHaveCount(0);
      const guide = page.locator('[data-training-hotkeys-suspended="true"]');
      const next = guide.getByRole("button", { name: copy.tour.continue, exact: true });
      const word = page.getByRole("heading", { name: "bank", exact: true });
      const definition = page.getByText("een zitmeubel voor meerdere mensen", { exact: true }).first();
      const steps: [string, string, Locator, Locator?][] = [
        ["1-training", copy.tour.returnTrainingTitle, page.locator('[data-onboarding="nav-training"]:visible')],
        ["2-launch", copy.tour.startTitle, page.locator('[data-onboarding="launch"]')],
        ["3-word", copy.tour.wordTitle, next, word],
        ["4-reveal", copy.tour.revealTitle, page.locator('[data-onboarding="reveal"]')],
        ["5-answer", copy.tour.answerTitle, next, definition],
        ["6-learn", copy.tour.liveLearnTitle, page.locator('[data-onboarding="learn"]')],
        ["7-close", copy.tour.exitTitle, page.locator('[data-onboarding="session-close"]')],
        ["8-done", copy.tour.basicDoneTitle, guide.getByRole("button", { name: copy.tour.done, exact: true })],
      ];
      for (const [step, title, action, subject] of steps) {
        await expect(guide.getByRole("heading")).toHaveText(title);
        await expect(guide).toHaveCSS("direction", registry[ui].direction);
        await checkStep(page, guide, action, prefix + step, subject ?? (step === "8-done" ? undefined : action));
        if (step === "2-launch") expect(requests.sessionStarts).toHaveLength(0);
        await action.tap();
      }
      await expect(guide).toHaveCount(0);
      const resume = page.getByRole("button", { name: copy.ui.trainingOverview.continue, exact: true });
      await expect(resume).toBeVisible();
      await expect(page.getByRole("heading", { name: "In de supermarkt" })).toBeVisible();
      await resume.tap();
      await expect(page.getByTestId("training-sense-card-stage")).toBeVisible();
      await expect(offer).toHaveCount(0);
      expect(claims).toEqual([market]);
      expect(requests.sessionStarts).toEqual([resumeRequest]);
      expect(requests.progressActions).toEqual([expect.objectContaining({ actionId: "start-learning" })]);
    });
  });
}
