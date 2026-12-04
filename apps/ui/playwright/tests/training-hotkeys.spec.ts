import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test("word training accepts letters with a rating button focused and supports an arrow-only clicker", async ({ page }) => {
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

  await page.keyboard.down("Space");
  await expect(card).toHaveAttribute("data-side", "answer");
  await expect(card.getByRole("button", { name: "Again", exact: true })).toBeFocused();
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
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

test("shortcut settings reject conflicts and update the overview and badges after a reload", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).filter({ visible: true }).click();
  const slot = page.getByRole("button", { name: /^Good 2 / });
  await slot.click();
  await page.keyboard.press("h");
  await expect(page.getByRole("status").filter({ hasText: "Already assigned to Again." })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(slot).toHaveAccessibleName("Good 2 (Space)");

  await page.reload();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  if (await settings.getAttribute("aria-current") !== "page") await settings.click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).filter({ visible: true }).click();
  await expect(slot).toHaveAccessibleName("Good 2 (Space)");

  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Training", exact: true }).click();
  await page.getByRole("button", { name: "Start training", exact: true }).click();
  const card = page.getByTestId("training-sense-card-stage");
  const reveal = card.getByRole("button", { name: "Show answer", exact: true });
  await expect(reveal).toBeEnabled();
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog.getByText("Space", { exact: true })).toHaveCount(2);
  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "face");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press("Shift+h");
  await expect(reveal.locator("kbd")).toHaveText("Space / →");
  await page.keyboard.press("ArrowRight");
  const good = card.getByRole("button", { name: "Good", exact: true });
  await expect(good.locator("kbd")).toHaveText("K / Space");
  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveAttribute("data-side", "answer");
  await page.keyboard.press("Shift+h");
  await expect(good.locator("kbd")).toHaveCount(0);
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
