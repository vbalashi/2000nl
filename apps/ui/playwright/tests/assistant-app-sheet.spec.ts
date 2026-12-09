import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

for (const width of [541, 1240]) {
  const narrow = width === 541;
  test(`one chat follows Training, Settings and Library at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const requests: { screenLabel: string; word: string; trainingScreen?: unknown }[] = [];
    await page.route("**/api/library/card-assistant", async route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { allowed: true } });
      requests.push(route.request().postDataJSON());
      await route.fulfill({ json: { mode: "provider", message: `Answer from ${requests.at(-1)?.screenLabel}`, suggestions: [] } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });

    const header = page.getByTestId("app-header");
    const launcher = header.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    const close = panel.getByRole("button", { name: "Close assistant", exact: true });
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    const start = page.getByRole("button", { name: "Start training", exact: true });
    await expect(start).toBeVisible();

    if (narrow) {
      await panel.evaluate(element => element.addEventListener("transitionrun", event => {
        if (event.target === element && (event as TransitionEvent).propertyName === "transform") {
          element.setAttribute("data-test-motion", element.getAttribute("data-open")!);
        }
      }));
    }
    const inactiveColor = await launcher.evaluate(button => getComputedStyle(button).backgroundColor);
    await launcher.focus();
    await launcher.press("Enter");
    await expect(launcher).toHaveAttribute("aria-expanded", "true");
    const activeColor = await launcher.evaluate(button => getComputedStyle(button).backgroundColor);
    expect(activeColor).not.toBe(inactiveColor);
    await launcher.hover();
    await expect(launcher).toHaveCSS("background-color", activeColor);
    await expect(close).toBeFocused();
    if (narrow) {
      await expect(panel).toHaveAttribute("data-test-motion", "true");
      await expect.poll(async () => (await panel.boundingBox())!.y).toBeCloseTo((await header.boundingBox())!.height);
      await expect(page.getByRole("main", { includeHidden: true })).toHaveAttribute("inert", "");
    } else {
      await expect.poll(async () => (await panel.boundingBox())!.width).toBeCloseTo(372, 0);
      await expect(start).toBeInViewport();
    }
    await composer.fill("What's available in my current training?");
    await composer.press("Enter");
    await expect(panel.getByText("Answer from Training", { exact: true })).toBeVisible();
    expect(requests[0]).toMatchObject({ screenLabel: "Training", trainingScreen: expect.any(Object) });
    await composer.fill("A draft kept across screens");
    await launcher.click();
    if (narrow) await expect(panel).toHaveAttribute("data-test-motion", "false");
    await expect(panel).toBeHidden();
    await expect(launcher).toBeFocused();

    await header.locator('[data-tour="settings-button"]').click();
    const settings = page.getByRole("region", { name: "Settings", exact: true });
    await settings.getByRole("navigation", { name: /Settings sections/i })
      .getByRole("button", { name: "Languages", exact: true }).click();
    const interfaceLanguage = settings.getByRole("button", { name: "Interface language", exact: true });
    await expect(interfaceLanguage).toBeVisible();
    await launcher.press("Space");
    await expect(composer).toHaveValue("A draft kept across screens");
    await expect(panel.getByText("Answer from Training", { exact: true })).toBeVisible();
    await composer.press("Enter");
    await expect(panel.getByText("Answer from Settings", { exact: true })).toBeVisible();
    await composer.fill("An unsent question in Settings");
    if (narrow) {
      await page.evaluate(() => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, "height", { configurable: true, value: window.innerHeight - 300 });
        viewport.dispatchEvent(new Event("resize"));
      });
      await expect.poll(async () => {
        const field = (await composer.boundingBox())!;
        return field.y + field.height;
      }).toBeLessThan(600);
      await page.evaluate(() => {
        const viewport = window.visualViewport!;
        Reflect.deleteProperty(viewport, "height");
        viewport.dispatchEvent(new Event("resize"));
      });
      await expect(panel).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
      const grip = (await panel.locator("[data-assistant-sheet-grip]").boundingBox())!;
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 120, { steps: 6 });
      await page.mouse.up();
    } else {
      await composer.press("Escape");
    }
    await expect(panel).toBeHidden();
    await expect(launcher).toBeFocused();
    await expect(interfaceLanguage).toBeVisible();

    await page.getByRole("button", { name: "Library", exact: true }).click();
    const search = page.getByRole("textbox", { name: "Search words", exact: true });
    await search.fill("een zitmeubel");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await launcher.click();
    await expect(panel).toHaveCSS("transition-property", "none");
    await expect(composer).toHaveValue("An unsent question in Settings");
    await composer.press("Enter");
    await expect(panel.getByText("Answer from Library", { exact: true })).toBeVisible();
    expect(requests.at(-1)).toMatchObject({ screenLabel: "Library", word: "een zitmeubel" });
    await launcher.press("Escape");
    await expect(panel).toBeHidden();
    await expect(launcher).toBeFocused();
    await expect(search).toHaveValue("een zitmeubel");
  });
}
