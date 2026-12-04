import { expect, test, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

// A 70 ms synthetic tone, encoded with the API's actual MP3 content type.
const sample = Buffer.from(
  "//MoxAAM8ALRv0EYAqkAZLh//+AD4Pg+D58EInB85dLg+D4P8EOD7//D/AjsoD+sHDmIAf1gQ5kAf4EOcP9Hv6F0mHf/+icy" +
  "//MoxAcN6LKQAZt4AB+C/jJgQ6bAkBYgNkOQqEHJhYD2HKTkJKl9APCq7ErldB////evbWhfBUJA1+JToNL0DCcuXCuGdgAi" +
  "//MoxAoPwRKsAZRoAAdoOuggDAmHHseiHXCUGHHn/lAzNzT/zM3NEzf/80WDgn/hEHBOc/1gRLjX/6XIuR//7kXImZmbWs0c" +
  "//MoxAYNUIKQAcwYAJie8dCECQEgPGMBkJRkutNWYCAhQdiIGgafBoGj1QNA1iIGj2DQd1A0/EQd4NdT6kxBTUU0LjCqqqqq",
  "base64",
);

async function trackTrainingPlayback(page: Page) {
  await page.route("**/api/platform/v2/audio", route => route.fulfill({
    contentType: "audio/mpeg",
    body: sample,
  }));
  const plays = await page.evaluateHandle(() => {
    const calls: string[] = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      const source = this.src;
      await play.call(this);
      if (!source.startsWith("data:")) calls.push(source);
    };
    return calls;
  });
  return () => plays.evaluate(calls => calls.length);
}

test("training pins keep face audio, answer audio and translation independent across cards", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  const playCount = await trackTrainingPlayback(page);
  const card = page.getByTestId("training-sense-card-stage");
  const faceAudio = card.locator('[data-training-media-pin="faceAudio"]');
  const answerAudio = card.locator('[data-training-media-pin="answerAudio"]');
  const translation = card.locator('[data-training-media-pin="translation"]');

  await page.getByRole("button", { name: "Start training", exact: true }).click();
  await expect(faceAudio).toBeEnabled();
  const initialPlays = await playCount();
  await faceAudio.hover();
  await page.mouse.down();
  await expect(faceAudio).toHaveAttribute("data-training-media-pinned", "true");
  await expect.poll(playCount).toBe(initialPlays + 1);
  await page.mouse.up();

  await page.keyboard.press("Space");
  await expect(answerAudio).toHaveAttribute("data-training-media-pinned", "false");
  await expect(translation).toHaveAttribute("aria-pressed", "false");
  await answerAudio.click({ modifiers: ["Shift"] });
  await translation.click({ modifiers: ["Shift"] });
  await expect(answerAudio).toHaveAttribute("data-training-media-pinned", "true");
  await expect(translation).toHaveAttribute("data-training-media-pinned", "true");
  await expect(translation).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByText("a piece of furniture that seats several people", { exact: true })).toBeVisible();
  await expect.poll(playCount).toBe(initialPlays + 2);

  await page.keyboard.press("k");
  await expect(faceAudio).toHaveAttribute("data-training-media-pinned", "true");
  await expect.poll(playCount).toBe(initialPlays + 3);
  await page.keyboard.press("Space");
  await expect(translation).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByText("a piece of furniture that seats several people", { exact: true })).toBeVisible();
  await expect.poll(playCount).toBe(initialPlays + 4);

  await translation.click();
  await expect(translation).toHaveAttribute("aria-pressed", "false");
  await expect(translation).toHaveAttribute("data-training-media-pinned", "true");
  await translation.click({ modifiers: ["Shift"] });
  await translation.click();
  await translation.click({ modifiers: ["Shift"] });
  await expect(translation).toHaveAttribute("aria-pressed", "true");
  await translation.click({ modifiers: ["Shift"] });
  await expect(translation).toHaveAttribute("aria-pressed", "true");
  await answerAudio.click({ modifiers: ["Shift"] });
  await expect(translation).toHaveAttribute("data-training-media-pinned", "false");
  await expect(answerAudio).toHaveAttribute("data-training-media-pinned", "false");

  await page.keyboard.press("k");
  await expect(faceAudio).toHaveAttribute("data-training-media-pinned", "true");
  await expect.poll(playCount).toBe(initialPlays + 5);
  await faceAudio.click({ modifiers: ["Shift"] });
  await expect(faceAudio).toHaveAttribute("data-training-media-pinned", "false");
  await page.keyboard.press("Space");
  await expect(translation).toHaveAttribute("aria-pressed", "false");
  expect(await playCount()).toBe(initialPlays + 5);

  await page.keyboard.press("k");
  await expect(faceAudio).toHaveAttribute("data-training-media-pinned", "false");
  expect(await playCount()).toBe(initialPlays + 5);
});

test("a touch hold plays audio and shows translation when pinned", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "Trusted touch input for a timed hold uses Chromium DevTools.");
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    const playCount = await trackTrainingPlayback(page);
    await page.getByRole("button", { name: "Start training", exact: true }).tap();
    const audio = page.locator('[data-training-media-pin="faceAudio"]');
    await expect(audio).toBeEnabled();
    const audioBox = (await audio.boundingBox())!;
    const devtools = await page.context().newCDPSession(page);
    await devtools.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: audioBox.x + audioBox.width / 2, y: audioBox.y + audioBox.height / 2 }],
    });
    await expect(audio).toHaveAttribute("data-training-media-pinned", "true");
    await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(playCount).toBe(1);

    await page.getByRole("button", { name: "Show answer", exact: true }).tap();
    const translation = page.locator('[data-training-media-pin="translation"]');
    await expect(translation).toBeEnabled();
    const { x, y, width, height } = (await translation.boundingBox())!;
    for (const pinned of ["true", "false"]) {
      await devtools.send("Input.dispatchTouchEvent", {
        type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
      });
      await expect(translation).toHaveAttribute("data-training-media-pinned", pinned);
      await expect(translation).toHaveAttribute("aria-pressed", "true");
      await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(translation).toHaveAttribute("aria-pressed", "true");
    }
    await translation.tap();
    await expect(translation).toHaveAttribute("aria-pressed", "false");
    expect(await playCount()).toBe(1);
  } finally {
    await page.close();
  }
});
