import { expect, test, type Locator } from "@playwright/test";
import { assertTestFontsReady } from "../utils/assertTestFontsReady";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

async function pressAndWaitForScrollEnd(scroll: Locator, key: string) {
  await scroll.evaluate(node => {
    node.setAttribute("data-qa-scroll-ended", "false");
    node.addEventListener("scrollend", () => node.setAttribute("data-qa-scroll-ended", "true"), { once: true });
  });
  await scroll.press(key);
  await expect(scroll).toHaveAttribute("data-qa-scroll-ended", "true");
}

async function expectTrainingScrollCues(reading: Locator) {
  const edges = reading.locator("..");
  const up = edges.locator('[data-scroll-affordance="top"]');
  const down = edges.locator('[data-scroll-affordance="bottom"]').getByRole("button");

  await expect(up).toHaveCount(0);
  await expect(down).toHaveCSS("border-top-width", "0px");
  await down.click();
  await expect.poll(() => reading.evaluate(node => node.scrollTop)).toBeGreaterThan(2);
  await reading.evaluate(node => { node.scrollTop = (node.scrollHeight - node.clientHeight) / 2; });
  await expect(up).toBeVisible();
  await expect(down).toBeVisible();
  await reading.press("End");
  await expect(down).toHaveCount(0);
  await expect(up).toBeVisible();
  await reading.press("Home");
  await expect(up).toHaveCount(0);
  await expect(down).toBeVisible();
}

for (const locale of ["en", "nl", "ru"]) {
  for (const viewport of [{ width: 844, height: 390 }, { width: 640, height: 400 }]) {
    test(`${locale} Extra retains a readable answer and ratings at ${viewport.width}×${viewport.height}`, async ({ page }, testInfo) => {
      // 640×400 is CSS-space reflow equivalent to 1280×800 at 200%, not native zoom.
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await setupAuthenticatedTrainingAttributionPage(page, 0, {
        visualProfile: "long-idiom",
        settingsOverrides: {
          reading_size_phone: "extra", reading_size_desktop: "extra",
          preferences: { onboardingCompleted: true, onboardingLanguage: locale },
        },
      });
      await assertTestFontsReady(page);
      await page.getByRole("button", { name: /Training starten|Start training|Начать тренировку/i }).click();
      await page.getByRole("button", { name: /Show answer|Antwoord tonen|Показать ответ/i }).click();
      const ratings = page.getByTestId("training-review-grid");
      await expect(ratings).toBeInViewport({ ratio: 1 });
      const scroll = page.getByTestId("training-answer-scroll");
      const body = await scroll.boundingBox();
      expect(body!.height).toBeGreaterThan(80);
      await pressAndWaitForScrollEnd(scroll, "End");
      await expect.poll(() => scroll.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(1);
      await pressAndWaitForScrollEnd(scroll, "Home");
      await expect.poll(() => scroll.evaluate(node => node.scrollTop)).toBe(0);
      await pressAndWaitForScrollEnd(scroll, "Space");
      await expect.poll(() => scroll.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
      await expect(page.getByTestId("training-sense-card-stage")).toHaveAttribute("data-side", "answer");
      await expect(ratings).toBeInViewport({ ratio: 1 });
      expect(await page.locator("html").evaluate(node => node.scrollWidth)).toBe(viewport.width);
      await page.addStyleTag({ content: `
        [data-testid="training-sense-card-stage"] :is(p, h2, span, button),
        [data-testid="training-session-chrome"] span {
          line-height: 1.5 !important;
          letter-spacing: .12em !important;
          word-spacing: .16em !important;
        }
        [data-testid="training-sense-card-stage"] p { margin-bottom: 2em !important; }
      ` });
      await expect(ratings).toBeInViewport({ ratio: 1 });
      if (locale === "nl" && viewport.width === 640) {
        await expect(ratings.locator("[data-columns]")).toHaveAttribute("data-columns", "2");
      }
      await expect.poll(() => page.getByTestId("training-card-frame").evaluate(node =>
        node.getAnimations().filter(animation => animation.playState === "running").length
      )).toBe(0);
      await expect.poll(async () => (await scroll.boundingBox())?.height ?? 0).toBeGreaterThan(48);
      if (locale === "nl" && viewport.width === 640) {
        const ratingHeights = await ratings.getByRole("button").evaluateAll(buttons =>
          buttons.map(button => button.getBoundingClientRect().height)
        );
        expect(Math.min(...ratingHeights)).toBeGreaterThanOrEqual(44);
      }
      expect(await page.locator("html").evaluate(node => node.scrollWidth)).toBe(viewport.width);
      await pressAndWaitForScrollEnd(scroll, "End");
      await expect.poll(() => scroll.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath("short-answer.png") });
    });
  }
}

test("a long reverse definition remains reachable without exposing an example", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dev/sense-card-gate?prototype=reading&mode=reverse&fixture=long&clean=1");
  await assertTestFontsReady(page);
  const stage = page.getByTestId("training-sense-card-stage");
  const region = page.getByRole("region", { name: "Kaartinhoud", exact: true });
  const prompt = stage.getByTestId("reverse-prompt");
  await expect(stage).toHaveAttribute("data-side", "face");
  await expect(prompt).toBeVisible();
  await region.press("End");
  await expect.poll(async () => {
    const promptBox = await prompt.boundingBox();
    const regionBox = await region.boundingBox();
    return promptBox!.y + promptBox!.height <= regionBox!.y + regionBox!.height;
  }).toBe(true);
  await expect(stage.getByRole("button", { name: "Hint tonen", exact: true })).toHaveCount(0);
  await expect(region.locator('[data-section="examples"]')).toHaveCount(0);
  await expect(stage).toHaveAttribute("data-side", "face");
  await expect(stage.getByRole("button", { name: "Antwoord tonen", exact: true })).toBeInViewport();
});

test("the selected translation at the end of a long Answer remains reachable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dev/sense-card-gate?prototype=reading&fixture=long&clean=1");
  await assertTestFontsReady(page);
  const stage = page.getByTestId("training-sense-card-stage");
  await stage.getByRole("button", { name: "Antwoord tonen", exact: true }).click();
  const toggle = stage.getByRole("button", { name: "Vertalen", exact: true });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const scroll = page.getByTestId("training-answer-scroll");
  const headword = stage.getByTestId("sense-card-headword-lockup");
  const dock = stage.getByTestId("training-sense-card-dock");
  const [headwordBefore, dockBefore] = await Promise.all([headword.boundingBox(), dock.boundingBox()]);
  await expect(headword).toBeVisible();
  await expectTrainingScrollCues(scroll);
  const lastTranslation = scroll.locator('[data-content-translation="true"]:not([inert] *)').last();
  await expect.poll(() => scroll.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await scroll.press("End");
  await expect.poll(() => scroll.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1);
  const translationBounds = await lastTranslation.evaluate(element => {
    const region = element.closest<HTMLElement>('[data-testid="training-answer-scroll"]')!;
    // A long paragraph may exceed the pane. The scroll contract guarantees
    // access to its final rendered line, rather than fitting all text at once.
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let lastText: Text | null = null;
    while (walker.nextNode()) {
      if (walker.currentNode.textContent?.trim()) lastText = walker.currentNode as Text;
    }
    if (!lastText) throw new Error("Selected translation has no readable text");
    const range = document.createRange();
    range.selectNodeContents(lastText);
    const text = Array.from(range.getClientRects()).at(-1)!;
    const contentTop = region.getBoundingClientRect().top + region.clientTop;
    const contentBottom = contentTop + region.clientHeight;
    return {
      fullyVisible: text.top >= Math.max(0, contentTop) &&
        text.bottom <= Math.min(window.innerHeight, contentBottom) &&
        text.left >= Math.max(0, region.getBoundingClientRect().left) &&
        text.right <= Math.min(window.innerWidth, region.getBoundingClientRect().right),
      textTop: text.top,
      textBottom: text.bottom,
      contentTop,
      contentBottom,
      scrollTop: region.scrollTop,
      scrollHeight: region.scrollHeight,
      clientHeight: region.clientHeight,
    };
  });
  expect(translationBounds.fullyVisible, JSON.stringify(translationBounds)).toBe(true);
  expect((await headword.boundingBox())!.y).toBeLessThan(headwordBefore!.y);
  expect(await dock.boundingBox()).toEqual(dockBefore);
  await scroll.press("Home");
  await expect.poll(() => scroll.evaluate(node => node.scrollTop)).toBe(0);
  await expect(headword).toBeInViewport();
});

test("reverse definition stays in place on reveal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/sense-card-gate?prototype=reading&mode=reverse&clean=1");
  await assertTestFontsReady(page);
  const stage = page.getByTestId("training-sense-card-stage");
  const prompt = stage.getByTestId("reverse-prompt");
  const region = stage.getByTestId("training-face-scroll");
  await expect(prompt).toBeInViewport();
  const before = await prompt.boundingBox();
  const text = await prompt.innerText();
  await expect(region.locator("aside")).toHaveCount(0);
  await stage.getByRole("button", { name: "Antwoord tonen", exact: true }).click();
  const definition = stage.locator('[data-kind="definition"]').first();
  await expect(definition).toHaveText(text);
  await expect(stage.getByTestId("training-sense-card-dock")).toBeInViewport();
  const after = await definition.boundingBox();
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
});

test('short answer remains readable with legacy preferences', async ({page}) => {
  await page.setViewportSize({width:640,height:400});
  await page.emulateMedia({reducedMotion:'reduce'});
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile:'long-idiom',
    settingsOverrides:{reading_size_phone:'extra',reading_size_desktop:'extra',training_show_question_on_answer:false,preferences:{onboardingCompleted:true,onboardingLanguage:'en'}},
  });
  await assertTestFontsReady(page);
  await page.getByRole('button',{name:'Start training'}).click();
  await page.getByRole('button',{name:'Show answer'}).click();
  await expect(page.getByTestId('training-question-reminder')).toHaveCount(0);
  const reading=page.getByTestId('training-answer-scroll');
  expect((await reading.boundingBox())!.height).toBeGreaterThan(80);
  await reading.press('End');
  await expect.poll(()=>reading.evaluate(element=>element.scrollHeight-element.clientHeight-element.scrollTop)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('training-review-grid')).toBeInViewport({ratio:1});
});

test('a long reverse question and answer remain reachable in a short viewport', async ({page}) => {
  await page.setViewportSize({width:320,height:568});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/dev/sense-card-gate?prototype=reading&mode=reverse&fixture=long&clean=1');
  await assertTestFontsReady(page);
  const stage=page.getByTestId('training-sense-card-stage');
  const prompt=await stage.getByTestId('reverse-prompt').innerText();
  await stage.getByRole('button',{name:'Antwoord tonen',exact:true}).click();
  const reading=page.getByTestId('training-answer-scroll');
  await expect(reading).toContainText(prompt);
  await reading.press('End');
  await expect.poll(()=>reading.evaluate(element=>element.scrollHeight-element.clientHeight-element.scrollTop)).toBeLessThanOrEqual(1);
  await reading.press('Home');
  await expect.poll(()=>reading.evaluate(element=>element.scrollTop)).toBe(0);
  await expect(stage.getByTestId('sense-card-headword-lockup')).toBeInViewport();
  await expect(stage.getByTestId('training-sense-card-dock')).toBeInViewport({ratio:1});
});

test('a tall viewport pins the word and rating dock while the answer scrolls', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/dev/sense-card-gate?prototype=reading&fixture=long&clean=1');
  await assertTestFontsReady(page);
  const stage=page.getByTestId('training-sense-card-stage');
  await stage.getByRole('button',{name:'Antwoord tonen',exact:true}).click();
  const reading=page.getByTestId('training-answer-scroll');
  const header=stage.getByTestId('sense-card-headword-lockup');
  const dock=stage.getByTestId("training-sense-card-dock");
  const dockBefore=await dock.boundingBox();
  await page.addStyleTag({ content: '[data-testid="training-answer-scroll"] [data-kind="example"]:first-of-type { min-height: 850px }' });
  // The fitted examples update the reading height through ResizeObserver.
  await expect.poll(() => reading.evaluate(element => element.scrollHeight - element.clientHeight))
    .toBeGreaterThanOrEqual(150);
  await reading.evaluate(element => { element.scrollTop = 150; });
  await expect.poll(() => reading.evaluate(element => element.scrollTop)).toBe(150);
  const pinned=await header.boundingBox();
  await expect(reading.locator('[data-scroll-affordance="top"]')).toBeVisible();
  await reading.press('End');
  await expect.poll(()=>reading.evaluate(element=>element.scrollHeight-element.clientHeight-element.scrollTop)).toBeLessThanOrEqual(1);
  expect((await header.boundingBox())!.y).toBeCloseTo(pinned!.y, 1);
  expect(await dock.boundingBox()).toEqual(dockBefore);
});

test('reading focus follows the answer region across viewport changes without stealing button focus', async ({page}) => {
  await page.setViewportSize({width:390,height:568});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/dev/sense-card-gate?prototype=reading&fixture=long&clean=1');
  await assertTestFontsReady(page);
  const stage=page.getByTestId('training-sense-card-stage');
  await stage.getByRole('button',{name:'Antwoord tonen',exact:true}).click();
  const reading=page.getByTestId('training-answer-scroll');
  await expect(reading).toBeInViewport();
  await page.addStyleTag({ content: '[data-testid="training-answer-scroll"] [data-kind="example"]:first-of-type { min-height: 850px }' });
  await reading.focus();
  await expect(reading).toBeFocused();
  await page.setViewportSize({width:390,height:844});
  await expect(reading).toBeInViewport();
  await expect(reading).toBeFocused();
  await reading.press('End');
  await expect.poll(()=>reading.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await page.setViewportSize({width:390,height:568});
  await expect(reading).toBeInViewport();
  await expect(reading).toBeFocused();
  await reading.press('End');
  await expect.poll(()=>reading.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  const action=stage.getByRole('button',{name:'Opnieuw',exact:true});
  await action.focus();
  await page.setViewportSize({width:390,height:844});
  await expect(reading).toBeInViewport();
  await expect(action).toBeFocused();
});
