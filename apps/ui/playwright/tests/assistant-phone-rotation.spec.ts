import { devices, expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test.use({ ...devices["iPhone 13"], browserName: "webkit" });

test("A chat draft survives phone rotation and can be sent from a narrow viewport", async ({ page }, info) => {
  const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
  const question = "What does this example mean?";
  const answer = "Let us look at the example in its context.";
  const questions: string[] = [];
  await page.route("**/api/library/card-assistant", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
    questions.push(route.request().postDataJSON().question);
    return route.fulfill({ json: { mode: "provider", message: answer, suggestions: [] } });
  });
  const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    userId, visualProfile: "answer", useUuidSessionId: true,
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });

  await page.locator('[data-tour="global-assistant"]:visible').last().tap();
  const panel = page.locator("#global-assistant-panel");
  const input = panel.getByRole("textbox", { name: "Message to the assistant" });
  const close = panel.getByRole("button", { name: "Close assistant", exact: true });
  const send = panel.getByRole("button", { name: "Send", exact: true });
  await input.tap();
  await input.fill(question);

  for (const [width, height] of [[390, 844], [844, 390], [390, 400], [320, 568]]) {
    await page.setViewportSize({ width, height });
    if (width > height) {
      const portraitPrompt = page.getByRole("alert").filter({ hasText: "Turn your phone upright to continue." });
      await expect(portraitPrompt).toBeVisible();
      await expect(page.locator("[data-app-frame]")).toHaveAttribute("inert", "");
    } else {
      await expect(input).toHaveValue(question);
      for (const control of [input, close, send]) {
        await expect(control).toBeInViewport({ ratio: 0.99 });
        await expect.poll(() => control.evaluate(element => {
          const rect = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })).toBe(true);
      }
      const horizontalOverflow = await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(horizontalOverflow).toBeLessThanOrEqual(1);
    }
    await page.screenshot({ path: info.outputPath(`chat-${width}x${height}.png`), scale: "css" });
  }

  await send.tap();
  await expect(panel.getByText(answer, { exact: true })).toBeVisible();
  expect(questions).toEqual([question]);
  await close.tap();
  await expect(panel).not.toBeVisible();
  expect(requests.sessionStarts).toHaveLength(0);
});
