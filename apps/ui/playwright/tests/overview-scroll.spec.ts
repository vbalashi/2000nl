import { expect, test, type Locator, type Page } from "@playwright/test";
import { freshProgress } from "../../app/games/progress";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, installSupabaseSession } from "../utils/supabaseTestSession";

// To include the compact catalog and Games, run this spec with
// COLLECTION_CATALOG_FILE="$PWD/playwright/fixtures/overview-collection.json" WORD_GAMES_DIR="$PWD/playwright/fixtures"
async function overview(page: Page) {
  await page.setViewportSize({width: 412, height: 860});
  await page.emulateMedia({reducedMotion: "reduce"});
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    deferNavigation: true, visualProfile: "answer", settingsOverrides: {preferences: {onboardingLanguage: "en"}},
  });
  await installSupabaseSession(page, buildFakeSupabaseSession({id: "training-attribution-user", email: "test@2000nl.test"}));
  const trainings = Array.from({length: 24}, (_, index) => ({
    id: "saved-" + index, name: "Practice " + index, languageCode: "nl",
    draft: {
      family: "meaning", scenarioId: "understanding", modes: ["word-to-definition"], cardFilter: "both",
      listValue: "curated:list-attribution", materialMode: "collection", newReviewRatio: 2,
      dateWindow: "all", sourceValue: "all", sessionSize: 5 + index,
    },
  }));
  await page.route("**/api/training/setups", route => route.fulfill({json: {
    revision: 1, document: {schemaVersion: 1, mainTrainingId: trainings[0].id, trainings},
  }}));
  await page.route("**/api/training/availability", route => route.fulfill({json: {
    dueToday: 3, totalReviews: 24, newCards: 12, timezone: "UTC", studyDay: "2026-10-12", asOf: new Date().toISOString(),
  }}));
  await page.route("**/api/training/word-progress**", route => route.fulfill({json: {
    goal: {key: "all", label: "Dutch", section: "all", known: 123, total: 2000}, version: "1",
  }}));
  await page.goto("/");
  await expect(page.getByRole("heading", {level: 2, name: "Practice 0"})).toBeVisible();
  return page.locator("[data-overview-scroll]:visible");
}

async function canSeeLastRow(view: Locator, last: Locator) {
  await expect(view).toHaveAttribute("tabindex", "0");
  await view.focus();
  await expect(view).toBeFocused();
  await view.press("End");
  await expect(view.page().locator('[data-scroll-affordance="bottom"]:visible')).toHaveCount(0);
  await expect(view.page().locator('[data-scroll-affordance="top"]:visible')).toBeVisible();
  await expect(last).toBeInViewport({ratio: 1});
  await last.click({trial: true});
}

test("overview scrolls from the cover, shows only available directions and releases a tall cover", async ({page}) => {
  const view = await overview(page);
  const hero = page.locator("[data-recipe]");
  const progress = page.getByRole("button", {name: /My Words/});
  const last = page.getByRole("button", {name: "Practice 23", exact: true});
  await expect(progress).toBeEnabled();
  await expect(view).toHaveCSS("scrollbar-width", "none");
  await expect(page.locator('[data-scroll-affordance="bottom"]:visible')).toBeVisible();
  await expect(page.locator('[data-scroll-affordance="top"]:visible')).toHaveCount(0);
  const before = [await hero.boundingBox(), await progress.boundingBox()];
  await hero.hover();
  await page.mouse.wheel(0, 170);
  await expect(page.locator("[data-scroll-affordance]:visible")).toHaveCount(2);
  await canSeeLastRow(view, last);
  expect([await hero.boundingBox(), await progress.boundingBox()]).toEqual(before);
  await view.press("Home");
  await expect(page.locator('[data-scroll-affordance="top"]:visible')).toHaveCount(0);
  await view.press("PageDown");
  await expect.poll(() => view.evaluate(el => el.scrollTop)).toBeGreaterThan(110);
  const first = page.getByRole("button", {name: "Practice 1", exact: true});
  await first.focus();
  await expect.poll(() => first.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.x + 5, rect.y + 5));
  })).toBe(true);
  await first.press("Tab");
  await expect(first).not.toBeFocused();
  await view.focus();
  await page.setViewportSize({width: 412, height: 590});
  await expect(page.locator('[data-pinned="hero"]')).toBeVisible();
  await canSeeLastRow(view, last);
  await expect(hero).toBeInViewport({ratio: 1});
  await expect(progress).not.toBeInViewport();
  await page.setViewportSize({width: 819, height: 360});
  await expect(page.locator('[data-pinned="none"]')).toBeVisible();
  await canSeeLastRow(view, last);
  await expect(hero).not.toBeInViewport();
  await view.press("Home");
  await expect(hero).toBeInViewport({ratio: 1});
});

test("search stays accessible above the keyboard and filtering removes obsolete cues", async ({page}) => {
  test.skip(!process.env.COLLECTION_CATALOG_FILE, "Compact training list needs a collection preview");
  const view = await overview(page);
  const toggle = page.getByRole("button", {name: "Search trainings"});
  const before = await toggle.boundingBox();
  await view.press("End");
  await expect(page.locator('[data-scroll-affordance="top"]:visible')).toBeVisible();
  expect(await toggle.boundingBox()).toEqual(before);
  await toggle.click();
  const field = page.getByRole("searchbox");
  await expect(field).toBeFocused();
  await field.fill("Practice 23");
  // The list must not intercept cursor navigation in the search field.
  for (const key of ["Home", "End"]) {
    expect(await field.evaluate((el, key) =>
      el.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})), key)).toBe(true);
  }
  await expect(page.locator("[data-scroll-affordance]:visible")).toHaveCount(0);
  await field.clear();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, "height", {value: 390, configurable: true});
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expect.poll(async () => field.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(390);
  await expect(field).toBeFocused();
  const first = page.getByRole("button", {name: "Practice 1", exact: true});
  await expect(first).toBeInViewport({ratio: 1});
  await canSeeLastRow(view, page.getByRole("button", {name: "Practice 23", exact: true}));
  expect(await view.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(390);
});

test("Games keeps all exercises available, preserves selection and removes scroll cues when everything fits", async ({page}) => {
  test.skip(!process.env.WORD_GAMES_DIR, "Games navigation needs the Games feature enabled");
  const groups = ["stories", "articles", "verbs", "plural", "antonyms", "synonyms", "comparisons", "changes", "repair"];
  const items = Object.fromEntries(groups.map(id => [id, {
    id, key: id, word: "boek", skill: "article", task: "Article", prompt: "___ boek", answers: ["het"], explain: "het boek",
  }]));
  const packs = Object.fromEntries(groups.map(id => [id, [{id, title: "Boeken", description: "", items: [id]}]]));
  const bindings = Object.fromEntries(groups.map(id => [id, {entryId: "book"}]));
  await page.route("**/games/content?**", route => route.fulfill({json: {items, packs, bindings}}));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/games/words?scope=all", async route => {
    await waiting;
    await route.fulfill({json: ["book"]});
  });
  await page.route("**/games/results", route => route.fulfill({json: freshProgress()}));
  const view = await overview(page);
  await page.getByRole("button", {name: "Games", exact: true}).click();
  const loading = page.getByRole("status", {name: /Loading exercises/});
  await expect(loading.locator("svg")).toHaveCSS("opacity", "1");
  await expect(loading).toHaveText("");
  await expect(page.getByText(/Loading exercises/)).toHaveCount(0);
  release();
  await page.setViewportSize({width: 412, height: 610});
  const start = page.getByRole("button", {name: "Start", exact: true});
  await expect(page.locator("button[data-game]")).toHaveCount(groups.length - 1);
  await expect(page.getByRole("button", {name: /^(All exercises|Show less)$/})).toHaveCount(0);
  const before = await start.boundingBox();
  const last = page.getByRole("button", {name: /Stories ·/});
  const hasDivider = (button: Locator) => button.evaluate(el => getComputedStyle(el, "::after").content !== "none");
  expect(await hasDivider(page.locator('[data-game="comparisons"]'))).toBe(true);
  expect(await hasDivider(page.locator('[data-game="changes"]'))).toBe(false);
  expect(await hasDivider(page.locator('[data-game="repair"]'))).toBe(false);
  expect(await hasDivider(last)).toBe(false);
  await canSeeLastRow(view, last);
  expect(await start.boundingBox()).toEqual(before);
  const exercise = page.locator('[data-game="repair"]');
  await exercise.click();
  const atEnd = await view.evaluate(el => el.scrollTop);
  await start.click();
  await expect(page.getByTestId("game-card")).toBeVisible();
  await expect(view).toHaveCount(0);
  await page.getByRole("button", {name: "Leave round"}).click();
  await expect.poll(() => view.evaluate(el => el.scrollTop)).toBe(atEnd);
  await expect(exercise).toHaveAttribute("aria-pressed", "true");
  await page.emulateMedia({reducedMotion: "no-preference"});
  const back = page.getByRole("button", {name: "Back to games"});
  await last.click();
  await expect(back).toBeFocused();
  await expect(page.getByRole("heading", {name: "Stories", level: 1})).toBeVisible();
  expect((await back.boundingBox())!.y).toBeLessThan(140);
  await page.evaluate(() => history.back());
  await expect(last).toBeFocused();
  await expect(view).toHaveCount(1);
  await expect.poll(() => view.evaluate(el => el.scrollTop)).toBe(atEnd);
  await page.evaluate(() => history.forward());
  await expect(back).toBeFocused();
  await back.click();
  await expect(last).toBeFocused();
  await page.emulateMedia({reducedMotion: "reduce"});
  await last.click();
  await page.locator("button[data-pack]").first().click();
  await expect(page.getByTestId("game-card")).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(last).toBeFocused();
  const sets = page.locator('[data-section="sets"]');
  await sets.click();
  await expect(back).toBeFocused();
  await back.press("Escape");
  await expect(sets).toBeFocused();
  await expect(view).toHaveCount(1);
  await expect(exercise).toHaveAttribute("aria-pressed", "true");
  // Narrow phones replace the landscape catalog with a portrait prompt.
  const phone = await page.evaluate(() => Math.min(screen.width, screen.height) < 600 && matchMedia("(pointer: coarse)").matches);
  await page.setViewportSize({width: phone ? 390 : 819, height: 414});
  await expect(page.locator('[data-scroll-affordance="bottom"]:visible')).toBeVisible();
  await canSeeLastRow(view, last);
  await expect(start).toBeInViewport({ratio: 1});
  await page.setViewportSize({width: 819, height: 1000});
  await expect(page.locator("[data-scroll-affordance]:visible")).toHaveCount(0);
  await expect(view).not.toHaveAttribute("tabindex", "0");
});

async function startLongGame(page: Page, input: boolean, repetitions = 18) {
  test.skip(!process.env.WORD_GAMES_DIR, "Games navigation needs the Games feature enabled");
  const items = Object.fromEntries(["first", "second"].map(id => [id, {
    id, key: id, word: "boek", skill: "plural", task: "Plural", input,
    prompt: `${"A long example with extra context. ".repeat(repetitions)} ___`,
    answers: ["boeken"], options: input ? ["boeken", "boeks", "boekes", "boekers"] : ["boeken", "boeks"], explain: "Explanation. ".repeat(35),
  }]));
  const packs = {plural: [{id: "plural", title: "Books", description: "", items: Object.keys(items)}]};
  const bindings = Object.fromEntries(Object.keys(items).map(id => [id, {entryId: "book"}]));
  await page.route("**/games/content?**", route => route.fulfill({json: {items, packs, bindings}}));
  await page.route("**/games/words?scope=all", route => route.fulfill({json: ["book"]}));
  await page.route("**/games/results", route => route.fulfill({json: freshProgress()}));
  await overview(page);
  await page.getByRole("button", {name: "Games", exact: true}).click();
  await page.setViewportSize({width: 320, height: 400});
  await page.getByRole("button", {name: "Start", exact: true}).click();
  await expect(page.getByTestId("game-card-content")).toBeVisible();
}

test("keyboard play reveals an offscreen choice before submitting it", async ({page}) => {
  await startLongGame(page, false);
  const choices = page.locator("button[data-choice]:visible");
  const next = page.getByTestId("game-next");
  await choices.first().click();
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(choices.first()).toBeFocused();
  await expect(page.locator("#task")).toBeInViewport({ratio: 1});
  await page.keyboard.press("Enter");
  await expect(next).toBeDisabled();
  await expect(choices.first()).toBeInViewport({ratio: 1});
  await page.keyboard.press("ArrowDown");
  await expect(choices.last()).toBeFocused();
  await page.setViewportSize({width: 650, height: 320});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.setViewportSize({width: 320, height: 400});
  await expect(choices.last()).toBeFocused();
  await expect(choices.last()).toBeInViewport({ratio: 1});
  // A sliver of the button still hides the answer text.
  await choices.last().evaluate(button => {
    const body = button.closest('[data-testid="game-card-content"]')!;
    body.scrollTop += button.getBoundingClientRect().top - body.getBoundingClientRect().bottom + 2;
  });
  await page.keyboard.press("Enter");
  await expect(next).toBeDisabled();
  await expect(choices.last()).toBeInViewport({ratio: 1});
  await page.keyboard.down("Enter");
  await expect(next).toBeFocused();
  // The key stays down while focus moves to the result action.
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", {name: "Back to games"})).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("games-session").locator("button:focus")).toHaveCount(1);
});

test("a tablet keeps the active draft visible with a hardware keyboard on rotation", async ({page}) => {
  await startLongGame(page, true, 50);
  await page.setViewportSize({width: 834, height: 1194});
  const field = page.getByTestId("game-card").locator("input");
  await field.fill("boek");
  await expect(field).toBeInViewport({ratio: 1});
  await page.setViewportSize({width: 1194, height: 834});
  await expect.poll(() => page.getByTestId("game-card-content").evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(800);
  await expect(field).toBeInViewport({ratio: 1});
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("boek");
});

test("a tablet keeps a revealed choice visible after landscape reflow", async ({page}) => {
  await startLongGame(page, false, 50);
  await page.setViewportSize({width: 834, height: 1194});
  const choices = page.locator("button[data-choice]:visible");
  await choices.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(choices.last()).toBeFocused();
  await expect(choices.last()).toBeInViewport({ratio: 1});
  await page.setViewportSize({width: 1194, height: 834});
  await expect.poll(() => page.getByTestId("game-card-content").evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(800);
  await expect(choices.last()).toBeInViewport({ratio: 1});
  await expect(choices.last()).toBeFocused();
});

test("holding Enter through a save failure keeps the attempt for an explicit retry", async ({page}) => {
  await startLongGame(page, false);
  const attempts: string[] = [];
  await page.route("**/games/results", route => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts.push(route.request().postDataJSON().attemptId);
    return attempts.length < 3 ? route.fulfill({status: 503, json: {}}) : route.fallback();
  });
  await page.locator("button[data-choice]:visible").first().scrollIntoViewIfNeeded();
  await page.locator("button[data-choice]:visible").first().focus();
  await page.keyboard.down("Enter");
  const retry = page.getByRole("button", {name: "Try again"});
  await expect(retry).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(retry).toBeFocused();
  expect(attempts).toHaveLength(2);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("game-next")).toBeFocused();
  await expect.poll(() => attempts.length).toBe(3);
  expect(attempts[0]).toBeTruthy();
  expect(new Set(attempts).size).toBe(1);
});

test("a double tap on a choice keeps Next ready for the keyboard", async ({page, hasTouch}) => {
  await startLongGame(page, false, 1);
  await page.setViewportSize({width: 390, height: 844});
  const first = page.locator("button[data-choice]:visible").first();
  await expect(first).toBeInViewport({ratio: 1});
  const box = (await first.boundingBox())!;
  const pointer = hasTouch ? page.touchscreen.tap.bind(page.touchscreen) : page.mouse.click.bind(page.mouse);
  for (let i = 0; i < 2; i++) await pointer(box.x + box.width / 2, box.y + box.height / 2);
  const next = page.getByTestId("game-next");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(next).toBeDisabled();
  await expect(first).toBeFocused();
});

test("a double tap on Show options cannot submit the replacement Skip action", async ({page, hasTouch}) => {
  await startLongGame(page, true);
  const hint = page.getByRole("button", {name: "Show options"});
  const box = (await hint.boundingBox())!;
  const pointer = hasTouch ? page.touchscreen.tap.bind(page.touchscreen) : page.mouse.click.bind(page.mouse);
  await pointer(box.x + 12, box.y + box.height / 2);
  await pointer(box.x + 12, box.y + box.height / 2);
  await expect(page.getByTestId("game-next")).toBeDisabled();
  await expect(page.locator("button[data-choice]:visible").first()).toBeFocused();
});

test("game actions stay visible while long content scrolls and keyboard choices advance", async ({page}) => {
  await startLongGame(page, true);
  const content = page.getByTestId("game-card-content");
  const hint = page.getByRole("button", {name: "Show options"});
  await expect(hint).toBeInViewport({ratio: 1});
  await expect(page.locator("#task")).toBeInViewport({ratio: 1});
  const before = await hint.boundingBox();
  await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await hint.boundingBox())!.y).toBe(before!.y);
  await hint.focus();
  await page.keyboard.press("Enter");
  const choices = page.locator("button[data-choice]:visible");
  await expect(choices.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(choices.nth(2)).toBeFocused();
  await page.keyboard.press("Enter");
  const next = page.getByTestId("game-next");
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport({ratio: 1});
  const feedback = page.getByTestId("game-feedback");
  await expect.poll(async () => {
    const area = await content.boundingBox();
    const explanation = await feedback.boundingBox();
    return !!area && !!explanation && explanation.y >= area.y - 1 && explanation.y < area.y + area.height;
  }).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(content).toBeFocused();
  await page.keyboard.press("Home");
  await expect.poll(() => content.evaluate(el => el.scrollTop)).toBe(0);
  await page.keyboard.press("End");
  await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  const field = content.getByRole("textbox");
  await expect(field).toBeFocused();
  await expect(page.locator("#task")).toBeInViewport({ratio: 1});
  await page.keyboard.press("Tab");
  await expect(hint).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(field).toBeFocused();
  // Some phone browsers shrink only the visual viewport when the keyboard opens.
  await page.setViewportSize({width: 390, height: 844});
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, "height", {value: 500, configurable: true});
    Object.defineProperty(visualViewport!, "offsetTop", {value: 0, configurable: true});
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  const check = page.getByRole("button", {name: "Check", exact: true});
  await expect.poll(async () => (await check.boundingBox())!.y + (await check.boundingBox())!.height).toBeLessThanOrEqual(500);
  await expect.poll(async () => {
    const area = await content.boundingBox();
    const input = await field.boundingBox();
    return !!area && !!input && input.y >= area.y && input.y + input.height <= area.y + area.height;
  }).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, "offsetTop", {value: 120, configurable: true});
    visualViewport!.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(async () => (await check.boundingBox())!.y + (await check.boundingBox())!.height).toBeLessThanOrEqual(620);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, "offsetTop", {value: 0, configurable: true});
    visualViewport!.dispatchEvent(new Event("scroll"));
  });
  await field.fill("boeken");
  await page.keyboard.press("Escape");
  const stay = page.getByRole("button", {name: "Stay", exact: true});
  await expect(stay).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("boeken");
  await expect.poll(async () => (await check.boundingBox())!.y + (await check.boundingBox())!.height).toBeLessThanOrEqual(500);
  const checkBefore = (await check.boundingBox())!;
  await page.mouse.move(checkBefore.x + checkBefore.width / 2, checkBefore.y + checkBefore.height / 2);
  await page.mouse.down();
  await page.evaluate(async () => {
    Object.defineProperty(visualViewport!, "height", {value: 844, configurable: true});
    visualViewport!.dispatchEvent(new Event("resize"));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect.poll(async () => (await check.boundingBox())!.y).toBe(checkBefore.y);
  await page.mouse.up();
  await expect.poll(async () => (await next.boundingBox())?.y).toBeGreaterThan(500);
  await expect(page.getByTestId("game-next")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(content).toBeFocused();
});
