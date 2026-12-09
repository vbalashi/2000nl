import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test("@pilot opens the prepared successor before a delayed grade receipt", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED !== "true", "requires server display permits");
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
  await expect(page.getByRole("heading", { name: "woord2", exact: true })).toBeVisible();
  await expect(indicator).toHaveCount(0);
});
