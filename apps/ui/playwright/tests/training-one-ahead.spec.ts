import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test("@pilot opens the prepared successor before a delayed grade receipt", async ({ page }) => {
  const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    oneAhead: true,
    useUuidEntryIds: true,
    useUuidSessionId: true,
    sessionPlannedTotal: 5,
    actionDelayMs: 2200,
  });

  await page.getByRole("button", { name: /^(Start training|Training starten|Начать тренировку)$/ }).click();
  await expect(page.getByRole("heading", { name: "huis", exact: true })).toBeVisible();
  await expect.poll(() => requests.currentCards.reservations.length).toBe(1);

  await page.getByRole("button", { name: /^(Show answer|Antwoord tonen|Показать ответ)$/i }).click();
  await page.getByRole("button", { name: /^(Learn|Start learning|Begin met leren|Учить|Good|Goed|Хорошо)$/i }).first().click();

  await expect(page.getByRole("heading", { name: "woord2", exact: true })).toBeVisible({ timeout: 1000 });
  expect(requests.currentCards.promotions).toHaveLength(0);
  await expect(page.getByTestId("training-v2-loading")).toHaveCount(0);
  await expect.poll(() => requests.progressActions.length).toBe(1);
  await expect.poll(() => requests.currentCards.promotions.length).toBe(1);
  await expect(page.getByRole("heading", { name: "woord2", exact: true })).toBeVisible();
});

test("@pilot shows the indicator only for a slow transition without a reserved card", async ({ page }) => {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    useUuidEntryIds: true,
    useUuidSessionId: true,
    sessionPlannedTotal: 5,
    actionDelayMs: 2600,
  });
  await page.getByRole("button", { name: /^(Start training|Training starten|Начать тренировку)$/ }).click();
  await expect(page.getByRole("heading", { name: "huis", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^(Show answer|Antwoord tonen|Показать ответ)$/i }).click();
  await page.getByRole("button", { name: /^(Learn|Start learning|Begin met leren|Учить|Good|Goed|Хорошо)$/i }).first().click();

  const indicator = page.getByTestId("training-card-frame").getByTestId("loading-indicator");
  await expect(indicator).toHaveCount(0);
  await expect(indicator).toBeVisible({ timeout: 2000 });
  await expect(indicator.locator("..")).toHaveCSS("animation-name", /training-loading-appear/);
  await expect(page.getByRole("heading", { name: "woord2", exact: true })).toBeVisible();
  await expect(indicator).toHaveCount(0);
  const surface = page.getByTestId("training-card-swipe-wrapper");
  await expect(surface).toHaveCSS("animation-name", /training-card-arrival/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(surface).toHaveCSS("animation-name", "none");
});

test("@pilot preserves a quick second answer when the page reloads before the first receipt", async ({ page }) => {
  const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    oneAhead: true,
    useUuidEntryIds: true,
    useUuidSessionId: true,
    sessionPlannedTotal: 5,
    actionDelayMs: 1800,
  });

  await page.getByRole("button", { name: /^(Start training|Training starten|Начать тренировку)$/ }).click();
  await expect(page.getByRole("heading", { name: "huis", exact: true })).toBeVisible();
  await expect.poll(() => requests.currentCards.reservations.length).toBe(1);

  const answer = async () => {
    await page.getByRole("button", { name: /^(Show answer|Antwoord tonen|Показать ответ)$/i }).click();
    await page.getByRole("button", { name: /^(Learn|Start learning|Begin met leren|Учить|Good|Goed|Хорошо)$/i }).first().click();
  };
  await answer();
  await expect(page.getByRole("heading", { name: "woord2", exact: true })).toBeVisible({ timeout: 1000 });
  await answer();
  const savedAnswers = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith("2000nl.training.pending-grade:"));
    const outbox = key ? JSON.parse(localStorage.getItem(key)!) : null;
    return outbox?.pending?.map((grade: { request: { clientEventId: string } }) => grade.request.clientEventId) ?? [];
  });
  await expect.poll(async () => (await savedAnswers()).length, { timeout: 1200 }).toBe(2);
  const [first, second] = await savedAnswers();
  expect(first).not.toBe(second);
  expect(requests.currentCards.promotions).toHaveLength(0);

  await page.reload();
  await expect.poll(() => requests.progressActions.some(action => action.clientEventId === second)).toBe(true);
  await expect.poll(savedAnswers).toEqual([]);
  expect(requests.progressActions.map(action => action.clientEventId).filter(id => id !== first)).toEqual([second]);
  await expect(page.getByRole("heading", { name: "woord3", exact: true })).toBeVisible();
});
