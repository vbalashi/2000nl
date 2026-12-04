import { expect, test, type Request } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

for (const key of ["ArrowRight", "Enter"]) {
  test(`repeated reveal does not activate Learn, but a separate ${key} does`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.getByRole("button", { name: "Start training", exact: true }).click();
    const card = page.getByTestId("training-sense-card-stage");
    await expect(card.getByRole("button", { name: "Show answer", exact: true })).toBeEnabled();
    await page.keyboard.press("Shift+h");
    const heldKey = key === "ArrowRight" ? "ArrowRight" : "Space";
    await page.keyboard.down(heldKey);
    const learn = card.getByRole("button", { name: "Learn", exact: true });
    await expect(card).toBeFocused();
    await expect(card).toHaveCSS("outline-style", "none");
    await expect(learn).not.toBeFocused();
    await expect(learn).toHaveAttribute("aria-keyshortcuts", "ArrowRight Enter");
    await expect(learn.locator("kbd")).toHaveText(["→", "Enter"]);
    const started = (request: Request) =>
      new URL(request.url()).pathname === "/api/platform/v2/actions" && request.method() === "POST" &&
      request.postDataJSON().actionId === "start-learning";
    const learningRequests: string[] = [];
    page.on("request", request => { if (started(request)) learningRequests.push(request.url()); });
    await page.keyboard.down(heldKey);
    await page.keyboard.up(heldKey);
    await page.keyboard.press("Space");
    await expect(learn).toBeEnabled();
    expect(learningRequests).toEqual([]);
    // Explicit keyboard navigation still marks the focused button.
    for (let tab = 0; tab < 12 && !await learn.evaluate(button => button === document.activeElement); tab++) {
      await page.keyboard.press("Tab");
    }
    await expect(learn).toBeFocused();
    await expect(learn).toHaveCSS("outline-style", "solid");
    await card.focus();
    const intentional = page.waitForRequest(started);
    await page.keyboard.press(key);
    await intentional;
    expect(learningRequests).toHaveLength(1);
  });
}

test("the shortcut overview and individual keycaps use the dark palette", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    settingsOverrides: {
      practice_palette: "indigo", theme_preference: "system",
      preferences: { onboardingCompleted: true, onboardingLanguage: "en" },
    },
  });
  await page.getByRole("button", { name: "Start training", exact: true }).click();
  const card = page.getByTestId("training-sense-card-stage");
  const reveal = card.getByRole("button", { name: "Show answer", exact: true });
  await expect(reveal).toBeEnabled();
  await page.keyboard.press("Shift+h");
  const keycaps = reveal.locator("kbd");
  await expect(keycaps).toHaveText(["Space", "→"]);
  const buttonBackground = await reveal.evaluate(el => getComputedStyle(el).backgroundColor);
  const surface = await card.getByTestId("training-sense-card-shell").evaluate(el => getComputedStyle(el).backgroundColor);
  expect(surface).not.toBe(buttonBackground);
  for (const keycap of await keycaps.all()) {
    await expect(keycap).toHaveCSS("background-color", surface);
    await expect(keycap).not.toHaveCSS("box-shadow", "none");
  }
  await page.keyboard.press("Shift+/");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toHaveCSS("color-scheme", "dark");
  await expect(dialog).toHaveCSS("background-color", surface);
  const learnRow = dialog.locator("dl > div").filter({ has: page.getByText("Learn", { exact: true }) });
  await expect(learnRow.locator("kbd")).toHaveText(["→", "Enter"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("word training accepts Space and letters with a card button focused and supports an arrow-only clicker", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/platform/v2/audio", route => route.fulfill({
    contentType: "audio/mpeg",
    body: Buffer.from("SUQz", "base64"),
  }));
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  await page.getByRole("button", { name: "Start training", exact: true }).click();
  const card = page.getByTestId("training-sense-card-stage");
  await expect(card.getByRole("button", { name: "Show answer", exact: true })).toBeEnabled();
  const actions: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/platform/v2/actions" && request.method() === "POST") {
      const { reviewResult } = request.postDataJSON();
      if (reviewResult) actions.push(reviewResult);
    }
  });
  const audioPlays = await page.evaluateHandle(() => {
    const calls: string[] = [];
    HTMLMediaElement.prototype.play = function () {
      calls.push(this.src);
      return Promise.resolve();
    };
    return calls;
  });
  const initialPlays = await audioPlays.evaluate(calls => calls.length);
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => audioPlays.evaluate(calls => calls.length)).toBe(initialPlays + 1);

  await card.getByRole("button", { name: "Show hint", exact: true }).focus();
  await page.keyboard.down("Space");
  await expect(card).toHaveAttribute("data-side", "answer");
  await expect(card).toBeFocused();
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await page.keyboard.press("Space");
  await expect(card).toHaveAttribute("data-side", "answer");
  await card.getByTestId("training-answer-scroll").focus();
  await page.keyboard.press("Space");
  await expect(card).toHaveAttribute("data-side", "answer");
  expect(actions).toHaveLength(0);

  const translation = card.getByTestId("training-answer-header-actions").getByRole("button", { name: "Translate", exact: true });
  await expect(translation).toBeEnabled();
  await expect(translation).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("ArrowDown");
  await expect(translation).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("k");
  await expect.poll(() => actions).toEqual(["success"]);
  await expect(card).toHaveAttribute("data-side", "face");

  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "answer");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => actions).toEqual(["success", "fail"]);
  await expect(card).toHaveAttribute("data-side", "face");

  await page.keyboard.down("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "answer");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "answer");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => actions).toEqual(["success", "fail", "success"]);
});

for (const width of [390, 820]) {
  test(`touch does not leave a tooltip on the assistant or settings button at ${width}px`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true, isMobile: true });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    const assistant = page.locator('[data-tour="global-assistant"]:visible').last();
    await assistant.tap();
    await expect(page.locator("#global-assistant-panel")).toHaveAttribute("data-open", "true");
    const tooltip = assistant.locator("..").getByRole("tooltip");
    await expect(tooltip).toHaveCSS("opacity", "0");
    await page.getByRole("button", { name: "Close assistant", exact: true }).tap();
    const settings = page.locator('[data-tour="settings-button"]:visible').last();
    await settings.tap();
    await expect(page.getByRole("region", { name: "Settings", exact: true })).toBeVisible();
    await expect(settings.locator("..").getByRole("tooltip")).toHaveCSS("opacity", "0");
    await page.close();
  });
}

test("account shortcuts persist on reload and update the overview and badges", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: "answer",
    settingsOverrides: {
      preferences: {
        onboardingCompleted: true,
        onboardingLanguage: "en",
        trainingShortcuts: { details: ["Shift+R", "Shift+Space"] },
      },
    },
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).filter({ visible: true }).click();
  const slot = page.getByRole("button", { name: /^Good 2 / });
  await expect(slot).toBeEnabled();
  await expect(page.getByText("Assign up to two keys to each action.", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 755, height: 989 });
  const alternateHint = page.getByRole("button", { name: /^Show hint 2 / });
  await expect(alternateHint).toHaveText("");
  const primaryHint = page.getByRole("button", { name: "Show hint 1 (I)" });
  const primaryDetails = page.getByRole("button", { name: "Open word details 1 (Shift+R)" });
  const hintBounds = (await primaryHint.boundingBox())!;
  const detailsBounds = (await primaryDetails.boundingBox())!;
  const addBounds = (await alternateHint.boundingBox())!;
  expect(hintBounds.x + hintBounds.width).toBeCloseTo(detailsBounds.x + detailsBounds.width);
  expect(hintBounds.width).toBeLessThan(detailsBounds.width);
  expect(addBounds.x + addBounds.width).toBeLessThan(hintBounds.x);
  for (const key of ["Shift+R", "Shift+Space"]) {
    const binding = page.getByRole("button", { name: new RegExp(`^Open word details .*\\(${key.replace("+", "\\+")}\\)$`) });
    const dimensions = await binding.locator("kbd").evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const slot = node.parentElement!;
      const style = getComputedStyle(slot);
      return {
        lines: range.getClientRects().length,
        labelWidth: range.getBoundingClientRect().width,
        contentWidth: slot.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
          - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
      };
    });
    expect(dimensions.lines).toBe(1);
    expect(dimensions.labelWidth).toBeLessThanOrEqual(dimensions.contentWidth + 0.1);
  }
  await expect(page.getByRole("heading", { name: "Toggle translation" })).toBeVisible();
  const gradePreview = page.locator('[data-rating-preview][data-rating="Good"]');
  await expect(gradePreview).toHaveText("Good");
  const ratingAppearance = (node: Element) => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.borderRadius, style.color, getComputedStyle(node, "::before").backgroundColor];
  };
  const previewAppearance = await gradePreview.evaluate(ratingAppearance);
  const previewHeight = (await gradePreview.boundingBox())!.height;

  await primaryDetails.click();
  await page.keyboard.press("Backspace");
  await expect(primaryDetails).toHaveCount(0);
  const remaining = page.getByRole("button", { name: "Open word details 1 (Shift+Space)" });
  await expect(remaining).toBeEnabled();
  await expect(remaining).toBeFocused();
  const addAlternate = page.getByRole("button", { name: "Open word details 2 (Add key)" });
  await addAlternate.click();
  await page.keyboard.press("Shift+r");
  const alternateDetails = page.getByRole("button", { name: "Open word details 2 (Shift+R)" });
  await expect(alternateDetails).toBeEnabled();
  await expect(remaining).toBeVisible();
  await alternateDetails.click();
  await page.keyboard.press("Backspace");
  await expect(addAlternate).toBeEnabled();
  await remaining.click();
  await page.keyboard.press("Delete");
  const addDetails = page.getByRole("button", { name: "Open word details 1 (Add key)" });
  await expect(addDetails).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Open word details [12] / })).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await slot.click();
  await page.keyboard.press("h");
  await expect(page.getByRole("status").filter({ hasText: "Already assigned to Again." })).toBeVisible();
  const saved = page.waitForResponse(response => response.request().method() === "PATCH" &&
    new URL(response.url()).pathname === "/rest/v1/user_settings");
  await page.keyboard.press("Space");
  const save = await saved;
  expect(save.ok()).toBe(true);
  expect(save.request().postDataJSON().preferences).toMatchObject({
    onboardingCompleted: true, onboardingLanguage: "en", trainingShortcuts: { good: ["K", "Space"] },
  });
  await expect(slot).toHaveAccessibleName("Good 2 (Space)");

  await page.reload();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  if (await settings.getAttribute("aria-current") !== "page") await settings.click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).filter({ visible: true }).click();
  await expect(slot).toHaveAccessibleName("Good 2 (Space)");
  await expect(page.getByRole("heading", { name: "Built-in shortcuts" })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).some(key => key.includes("training-shortcuts")))).toBe(false);

  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Training", exact: true }).click();
  await page.getByRole("button", { name: "Start training", exact: true }).click();
  const card = page.getByTestId("training-sense-card-stage");
  const reveal = card.getByRole("button", { name: "Show answer", exact: true });
  await expect(reveal).toBeEnabled();
  await expect(page.getByTestId("training-session-chrome").getByRole("button", { name: "Keyboard shortcuts" })).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await reveal.dispatchEvent("keydown", { key: ".", code: "Slash", bubbles: true });
  await expect(dialog).toHaveCount(0);
  // Russian PC layout produces a comma on the physical Shift+/ chord.
  await reveal.dispatchEvent("keydown", { key: ",", code: "Slash", shiftKey: true, bubbles: true, cancelable: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Space", { exact: true })).toHaveCount(2);
  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "face");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press("Shift+h");
  await expect(reveal.locator("kbd")).toHaveText(["Space", "→"]);
  const hint = card.getByRole("button", { name: "Show hint", exact: true });
  await expect(hint.locator("kbd")).toHaveCount(0);
  await hint.hover();
  await expect(card.getByRole("tooltip", { name: /Show hint\s+I/ })).toHaveCSS("opacity", "1");
  await page.keyboard.press("i");
  await expect(card.getByRole("button", { name: "Hide hint", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  const good = card.getByRole("button", { name: "Good", exact: true });
  const goodFace = good.locator(":scope > span");
  expect(await goodFace.evaluate(ratingAppearance)).toEqual(previewAppearance);
  expect((await goodFace.boundingBox())!.height).toBeGreaterThan(previewHeight);
  await expect(good.locator("kbd")).toHaveText(["K", "Space"]);
  const reading = card.getByTestId("training-answer-scroll");
  await reading.focus();
  await reading.dispatchEvent("keydown", { key: "?", code: "Digit7", shiftKey: true, bubbles: true, cancelable: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reading).toBeFocused();
  await expect(reading).toHaveCSS("outline-style", "none");
  const translation = card.getByRole("button", { name: "Translate", exact: true });
  await expect(translation.locator("kbd")).toHaveCount(0);
  await page.setViewportSize({ width: 755, height: 989 });
  await translation.hover();
  const translationTooltip = translation.locator("..").getByRole("tooltip");
  await expect(translationTooltip).toHaveCSS("opacity", "1");
  await expect(translationTooltip).toHaveText("Translate T ↓");
  await expect(translationTooltip.locator("kbd")).toHaveText(["T", "↓"]);
  const keycapAppearance = (node: Element) => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.borderRadius];
  };
  expect(await translationTooltip.locator("kbd").first().evaluate(keycapAppearance))
    .toEqual(await good.locator("kbd").first().evaluate(keycapAppearance));
  expect(await translationTooltip.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "answer");
  await page.keyboard.press("Shift+h");
  await expect(good.locator("kbd")).toHaveCount(0);
  await good.focus();
  const review = page.waitForRequest(request => new URL(request.url()).pathname === "/api/platform/v2/actions" &&
    request.method() === "POST" && request.postDataJSON().reviewResult === "success");
  await page.keyboard.press("Space");
  await review;
  await expect(card).toHaveAttribute("data-side", "face");
});

test("idiom and sentence cards accept the same arrows after focus moves to a button", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dev/sense-card-gate?prototype=exercise");
  for (const exercise of ["Direct", "Reverse", "Sentence"]) {
    await page.getByRole("button", { name: exercise, exact: true }).click();
    const card = page.getByTestId("training-exercise-card");
    await expect(card.getByRole("button", { name: "Show answer", exact: true })).toBeEnabled();
    await page.keyboard.press("ArrowRight");
    await expect(card.getByRole("button", { name: "Again", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(card).toHaveAttribute("data-side", "face");
  }
});
