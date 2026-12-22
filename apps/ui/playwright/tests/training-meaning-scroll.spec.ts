import { expect, test, type Locator, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { assertTestFontsReady } from "../utils/assertTestFontsReady";

const longDefinition = "Een lang zitmeubel met een rugleuning voor twee of meer personen. ".repeat(20);

async function start(page: Page, waitForScene?: Promise<void>) {
  let playbackRequests = 0;
  await page.route("**/api/platform/v2/audio", route => {
    if (route.request().postDataJSON().prepareOnly) return route.fulfill({json: {status: "ready"}});
    playbackRequests++;
    return route.fulfill({contentType: "audio/mpeg", body: "ID3"});
  });
  await page.route("**/example-scene.svg", async route => {
    await waitForScene;
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><circle cx="160" cy="160" r="80"/></svg>',
    });
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: "answer",
    definitionText: waitForScene ? "Een zitmeubel." : longDefinition,
    settingsOverrides: {
      theme_preference: "system",
      training_audio_swipe_enabled: true,
      training_translation_swipe_enabled: true,
      preferences: {onboardingCompleted: true, onboardingLanguage: "en"},
    },
    transformLookupGroup: group => ({
      ...group, senseCount: 2, entryCount: 2,
      entries: group.entries.map(entry => entry.kind === "sense-card" ? {
        ...entry, meaningCount: 2,
        illustration: {src: "/example-scene.svg", provider: "owned", status: "accept"},
      } : entry),
    }),
  });
  await page.evaluate(() => { HTMLMediaElement.prototype.play = () => Promise.resolve(); });
  await assertTestFontsReady(page);
  await page.getByRole("button", {name: "Start training", exact: true}).click();
  const stage = page.getByTestId("training-sense-card-stage");
  if (waitForScene) return {stage, reading: stage.getByTestId("training-face-scroll"), audioRequests: () => playbackRequests};
  await stage.getByRole("button", {name: "Show answer"}).click();
  const reading = stage.getByTestId("training-answer-scroll");
  await expect(reading.locator("figure img")).toBeVisible();
  await expect(reading.getByRole("button", {name: /· nl$/i})).toHaveAttribute("aria-pressed", "true");
  return {stage, reading, audioRequests: () => playbackRequests};
}

// Locator.click() can scroll a displaced control back into view and hide a regression.
async function clickAtCenter(page: Page, target: Locator) {
  const {x, y, hit} = await target.evaluate(node => {
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return {x, y, hit: node.contains(document.elementFromPoint(x, y))};
  });
  expect(hit, `Control obscured at (${x}, ${y})`).toBe(true);
  await page.mouse.click(x, y);
}

for (const [width, height, colorScheme] of [
  [412, 844, "light"], [819, 800, "dark"], [819, 390, "light"],
] as const) {
  test(`meaning controls and word stay usable through scroll at ${width}×${height}`, async ({page}) => {
    await page.setViewportSize({width, height});
    await page.emulateMedia({colorScheme, reducedMotion: "reduce"});
    const {stage, reading, audioRequests} = await start(page);
    const dock = stage.getByTestId("training-sense-card-dock");
    const word = reading.getByTestId("sense-card-headword-lockup");
    const nl = reading.getByRole("button", {name: /· nl$/i});
    const en = reading.getByRole("button", {name: /· en$/i});
    const audio = reading.getByRole("button", {name: "Play audio"});
    const translate = reading.getByRole("button", {name: "Translate", exact: true});
    const up = stage.locator('[data-scroll-affordance="top"]');
    const down = stage.locator('[data-scroll-affordance="bottom"] button');
    const y = async (target: Locator) => (await target.boundingBox())!.y;
    const initialWord = await y(word);
    const initialTools = await audio.boundingBox();
    const initialLang = await nl.boundingBox();
    const initialDock = await dock.boundingBox();
    const initialScene = await y(reading.locator("figure"));
    const initialDefinition = await y(reading.locator('[data-kind="definition"]').first());

    await expect(reading).toHaveCSS("scrollbar-width", "none");
    await expect(up).toHaveCount(0);
    await expect(down).toBeVisible();
    await clickAtCenter(page, en);
    await expect(en).toHaveAttribute("aria-pressed", "true");
    // The pair reserves the taller definition to keep the picture stationary.
    await expect(down).toBeVisible();
    expect(await y(reading.locator("figure"))).toBeCloseTo(initialScene, 1);
    await clickAtCenter(page, nl);
    await expect(down).toBeVisible();

    const max = await reading.evaluate(node => node.scrollHeight - node.clientHeight);
    expect(max).toBeGreaterThan(180);
    const sizes = await reading.locator('[data-definition-version] p').evaluateAll(nodes =>
      nodes.map(p => parseFloat(getComputedStyle(p).fontSize)));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(Math.max(...sizes) * .85 - .01);
    if (height > 700) {
      await reading.evaluate(node => node.scrollTop = 8);
      await expect(up).toBeVisible();
      expect(await y(word)).toBeCloseTo(initialWord - 8, 0);
      expect(await y(up)).toBeLessThan(await y(word));
    }
    let pinned = 0;
    for (const top of [90, max]) {
      await reading.evaluate((node, value) => node.scrollTop = value, top);
      await expect(up).toBeVisible();
      await expect(down).toHaveCount(top === max ? 0 : 1);
      expect(await nl.boundingBox()).toEqual(initialLang);
      expect(await audio.boundingBox()).toEqual(initialTools);
      expect(await dock.boundingBox()).toEqual(initialDock);
      expect(await y(reading.locator("figure"))).toBeCloseTo(initialScene - top, 0);
      expect(await y(reading.locator('[data-kind="definition"]').first())).toBeCloseTo(initialDefinition - top, 0);
      const wordTop = await y(word);
      expect(wordTop).toBeLessThan(initialWord);
      const gap = wordTop - initialTools!.y - initialTools!.height;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(6);
      if (pinned) expect(wordTop).toBeCloseTo(pinned, 1);
      pinned = wordTop;
      expect(await y(up)).toBeGreaterThan(wordTop);
      if (top === 90) {
        const before = audioRequests();
        await clickAtCenter(page, audio);
        await expect.poll(audioRequests).toBeGreaterThan(before);
      }
      const indicator = word.locator("[data-meaning-indicator] button");
      await clickAtCenter(page, indicator);
      await expect(indicator).toHaveAttribute("aria-expanded", "true");
      await clickAtCenter(page, indicator);
      const pressed = await translate.getAttribute("aria-pressed");
      await clickAtCenter(page, translate);
      await expect(translate).not.toHaveAttribute("aria-pressed", pressed!);
      await clickAtCenter(page, translate);
      await expect(translate).toHaveAttribute("aria-pressed", pressed!);
      expect(await reading.evaluate(node => node.scrollTop)).toBeCloseTo(top, 0);
    }

    const article = reading.getByRole("button", {name: "Full article"});
    await clickAtCenter(page, article);
    const dialog = page.getByRole("dialog", {name: "Word details"});
    await dialog.getByRole("button", {name: "Close", exact: true}).click();
    await expect(article).toBeFocused();
    await clickAtCenter(page, en);
    await expect(en).toHaveAttribute("aria-pressed", "true");
    expect(await reading.evaluate(node => node.scrollTop)).toBeCloseTo(max, 0);
    await reading.press("Home");
    await expect(up).toHaveCount(0);
    expect(await y(word)).toBeCloseTo(initialWord, 1);
  });
}

test("vertical touch scrolls a long meaning without firing audio or translation", async ({page, browserName}) => {
  test.skip(browserName !== "chromium", "Touch input uses Chromium CDP");
  await page.setViewportSize({width: 412, height: 844});
  const {reading, audioRequests} = await start(page);
  const played = audioRequests();
  const translate = reading.getByRole("button", {name: "Translate", exact: true});
  const pressed = await translate.getAttribute("aria-pressed");
  const session = await page.context().newCDPSession(page);
  const drag = async (delta: number) => {
    await session.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [{x: 155, y: 380}]});
    for (let i = 1; i <= 5; i++) {
      await session.send("Input.dispatchTouchEvent", {type: "touchMove", touchPoints: [{x: 155, y: 380 + delta * i}]});
    }
    await session.send("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []});
  };
  await drag(-18);
  await expect.poll(() => reading.evaluate(node => node.scrollTop)).toBeGreaterThan(20);
  await reading.press("End");
  await expect(reading).toHaveAttribute("data-scroll-bottom", "clear");
  await drag(18);
  await expect(reading).toHaveAttribute("data-scroll-bottom", "faded");
  await expect(translate).toHaveAttribute("aria-pressed", pressed!);
  expect(audioRequests()).toBe(played);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("short windows release the word before it can cover the article", async ({page}) => {
  await page.setViewportSize({width: 819, height: 800});
  await page.emulateMedia({reducedMotion: "reduce"});
  const {stage, reading} = await start(page);
  await reading.focus();
  await page.setViewportSize({width: 819, height: 340});
  await expect(reading).toHaveAttribute("data-pinned", "toolbar");
  await expect(reading).toBeFocused();
  const word = reading.getByTestId("sense-card-headword-lockup");
  await reading.press("End");
  await expect(reading).toHaveAttribute("data-scroll-bottom", "clear");
  expect((await word.boundingBox())!.y).toBeLessThan((await reading.boundingBox())!.y);
  await expect(stage.getByTestId("training-sense-card-dock")).toBeInViewport({ratio: 1});
  await clickAtCenter(page, reading.getByRole("button", {name: "Full article"}));
  await expect(page.getByRole("dialog", {name: "Word details"})).toBeVisible();
});

test("a delayed illustration keeps its slot and fades in blurred until the answer", async ({page}) => {
  await page.setViewportSize({width: 412, height: 844});
  await page.emulateMedia({reducedMotion: "no-preference"});
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const {stage} = await start(page, waiting);
  const scene = stage.locator("figure");
  const image = scene.locator("img");
  await expect(scene).toHaveAttribute("data-decoded", "false");
  await expect(scene).toHaveCSS("opacity", "0");
  await expect(scene).toHaveCSS("transition-property", "opacity");
  const before = await image.boundingBox();
  expect(before!.height).toBeGreaterThan(100);
  release();
  await expect(scene).toHaveAttribute("data-decoded", "true");
  await expect(scene).toHaveCSS("opacity", "1");
  await expect(image).toHaveCSS("filter", "blur(22px)");
  expect(await image.boundingBox()).toEqual(before);
  await stage.getByRole("button", {name: "Show answer"}).click();
  await expect(image).toHaveCSS("filter", "none");
});
