import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const recordingWidth = Number(process.env.ASSISTANT_PANEL_RECORD_WIDTH);
const recording = recordingWidth === 541 || recordingWidth === 1240;
if (recording) {
  const size = { width: recordingWidth, height: 900 };
  test.use({ viewport: size, video: { mode: "on", size } });
}

for (const width of [541, 1240]) {
  const narrow = width === 541;
  test(`training chat at ${width}px keeps the launcher and card context when collapsed`, async ({ browserName, page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const recap = "The answer explains the current meaning of the word.";
    await page.route("**/api/library/card-assistant", route =>
      route.fulfill({ json: route.request().method() === "GET"
        ? { allowed: true }
        : { mode: "provider", message: recap, suggestions: [] } }));
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer", useUuidEntryIds: true, useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.getByRole("button", { name: "Start training", exact: true }).click();
    const card = page.getByTestId("training-sense-card-stage");
    await expect(card).toHaveAttribute("data-side", "face");
    const header = page.locator("[data-training-session-header]:visible");
    const launcher = header.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    const close = panel.getByRole("button", { name: "Close assistant", exact: true });
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });

    if (recording) {
      await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
      await page.waitForTimeout(800);
    }
    if (narrow) {
      await panel.evaluate(element => element.addEventListener("transitionrun", event => {
        if ((event as TransitionEvent).propertyName === "transform" && event.target === element) {
          element.setAttribute("data-test-motion", element.getAttribute("data-open")!);
        }
      }));
    }
    const idleColor = await launcher.evaluate(button => getComputedStyle(button).backgroundColor);
    await launcher.focus();
    await launcher.press("Enter");
    await expect(launcher).toHaveAttribute("aria-expanded", "true");
    const activeColor = await launcher.evaluate(button => getComputedStyle(button).backgroundColor);
    expect(activeColor).not.toBe(idleColor);
    await launcher.hover();
    await expect(launcher).toHaveCSS("background-color", activeColor);
    await expect(close).toBeFocused();
    if (narrow) {
      await expect(panel).toHaveAttribute("data-test-motion", "true");
      await expect.poll(() => panel.evaluate(async element => {
        await Promise.all(element.getAnimations().map(animation => animation.finished));
        return element.getBoundingClientRect().top;
      })).toBeCloseTo((await header.boundingBox())!.y + (await header.boundingBox())!.height);
      await expect(page.locator("[data-training-session-body]")).toHaveAttribute("inert", "");
    } else {
      await expect.poll(async () => (await panel.boundingBox())?.width).toBeCloseTo(372, 0);
      expect((await panel.boundingBox())!.x).toBeGreaterThan((await card.boundingBox())!.x + (await card.boundingBox())!.width - 1);
    }
    await expect(launcher).toBeInViewport();

    if (recording) await page.waitForTimeout(900);
    await composer.fill("Explain the meaning on this card");
    await composer.press("Enter");
    await expect(panel.getByText(recap, { exact: true })).toBeVisible();
    await composer.fill("A follow-up draft");
    if (recording) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: testInfo.outputPath("open.png") });
      await page.waitForTimeout(1200);
    }

    if (narrow) {
      // Programmatic visual-viewport occlusion exercises the same resize path as a soft keyboard.
      await page.evaluate(() => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, "height", { configurable: true, value: window.innerHeight - 300 });
        viewport.dispatchEvent(new Event("resize"));
      });
      expect((await composer.boundingBox())!.y + (await composer.boundingBox())!.height).toBeLessThan(600);
      await page.evaluate(() => {
        const viewport = window.visualViewport!;
        Reflect.deleteProperty(viewport, "height");
        viewport.dispatchEvent(new Event("resize"));
      });
    }
    await launcher.click();
    await expect(launcher).toHaveAttribute("aria-expanded", "false");
    await expect(launcher).toBeFocused();
    await expect(card).toHaveAttribute("data-side", "face");
    if (narrow) await expect(panel).toHaveAttribute("data-test-motion", "false");
    await expect(panel).toBeHidden();
    if (recording) await page.waitForTimeout(650);

    await launcher.press("Space");
    await expect(composer).toHaveValue("A follow-up draft");
    await expect(panel.getByText(recap, { exact: true })).toBeVisible();
    if (recording) await page.waitForTimeout(850);
    await composer.press("Escape");
    await expect(panel).toHaveAttribute("inert", "");
    await expect(launcher).toBeFocused();

    if (narrow && browserName === "chromium") {
      await launcher.click();
      await expect.poll(() => panel.evaluate(element => getComputedStyle(element).transform)).toBe("matrix(1, 0, 0, 1, 0, 0)");
      const grip = await panel.locator("[data-assistant-sheet-grip]").boundingBox();
      const x = grip!.x + grip!.width / 2;
      const y = grip!.y + grip!.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 22, { steps: 4 });
      await page.mouse.up();
      await expect(launcher).toHaveAttribute("aria-expanded", "true");
      await expect.poll(() => panel.evaluate(element => getComputedStyle(element).transform)).toBe("matrix(1, 0, 0, 1, 0, 0)");
      // Send a real touch sequence through Chromium instead of simulating a click on the grip.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (const delta of [20, 45, 80, 120]) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + delta }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(launcher).toHaveAttribute("aria-expanded", "false");
      await expect(launcher).toBeFocused();
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await launcher.press("Enter");
    await expect(panel).toHaveCSS("transition-property", "none");
    await expect(composer).toHaveValue("A follow-up draft");
    await launcher.press("Escape");
    await expect(panel).toBeHidden();
    await expect(launcher).toBeFocused();
    if (recording) await page.waitForTimeout(500);
  });
}
