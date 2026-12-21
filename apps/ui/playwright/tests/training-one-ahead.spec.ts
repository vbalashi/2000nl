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
  const question = page.getByTestId("training-face-scroll");
  await expect(question).toHaveCSS("animation-name", /nextQuestion/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(question).toHaveCSS("animation-name", "none");
});

for (const animation of [true, false]) {
  test(`@pilot keeps the dark card surface steady on advance with animation ${animation ? "on" : "off"}`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
    const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer",
      oneAhead: true,
      settingsOverrides: { theme_preference: "dark", training_animation_enabled: animation },
    });
    await page.getByRole("button", { name: "Training starten" }).click();
    await expect.poll(() => requests.currentCards.reservations.length).toBe(1);
    await page.getByRole("button", { name: "Antwoord tonen" }).click();
    await page.getByRole("button", { name: "Goed", exact: true }).click();
    await expect.poll(() => requests.currentCards.promotions.length).toBe(1);

    const question = page.getByTestId("training-face-scroll");
    await expect(question).toBeVisible();
    // animation-name survives completion, so this also catches short fades on fast machines.
    for (const id of ["training-card-swipe-wrapper", "training-sense-card-shell"]) {
      await expect(page.getByTestId(id)).toHaveCSS("animation-name", "none");
    }
    await expect(question).toHaveCSS("animation-name", animation ? /nextQuestion/ : "none");
  });
}

test("@pilot keeps the card background while waiting for the next display permit", async ({ page }) => {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: "answer",
    settingsOverrides: { theme_preference: "dark", training_animation_enabled: false },
  });
  await page.getByRole("button", { name: "Training starten" }).click();
  await page.getByRole("button", { name: "Antwoord tonen" }).click();
  const background = await page.getByTestId("training-sense-card-shell")
    .evaluate(node => getComputedStyle(node).backgroundColor);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/platform/v2/training/current-card", async route => {
    if (route.request().postDataJSON().operation === "acknowledge") await waiting;
    await route.fallback();
  });
  try {
    await page.getByRole("button", { name: "Goed", exact: true }).click();
    await expect(page.getByTestId("training-v2-loading")).toBeAttached();
    await expect(page.getByTestId("training-card-swipe-wrapper")).toHaveCSS("background-color", background);
    await expect(page.getByTestId("training-sense-card-shell")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByTestId("training-face-scroll")).toBeVisible();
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

test("@pilot recovers the next word after a grade outlives its reservation", async ({ page }) => {
  await page.clock.install();
  const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    oneAhead: true, useUuidEntryIds: true, useUuidSessionId: true, sessionPlannedTotal: 5,
  });
  const attempts: string[] = [];
  let connected = false;
  await page.route("**/api/platform/v2/actions", async route => {
    attempts.push(route.request().postDataJSON().clientEventId);
    if (!connected) return route.abort("internetdisconnected");
    return route.fallback();
  });
  const answer = async () => {
    await page.getByRole("button", { name: /^(Show answer|Antwoord tonen|Показать ответ)$/i }).click();
    await page.getByRole("button", { name: /^(Learn|Start learning|Begin met leren|Учить|Good|Goed|Хорошо)$/i }).first().click();
  };
  await page.getByRole("button", { name: /^(Start training|Training starten|Начать тренировку)$/ }).click();
  await expect.poll(() => requests.currentCards.reservations.length).toBe(1);
  await answer();
  await expect(page.getByRole("heading", { name: "woord2", exact: true })).toBeVisible();
  await expect.poll(() => attempts.length).toBeGreaterThan(0);
  const initialSelections = requests.session.length;
  await page.clock.fastForward(121_000);
  const retry = page.getByRole("button", { name: /^(Retry|Try again|Opnieuw proberen|Повторить)$/i });
  await expect(retry).toBeVisible();
  expect(requests.session).toHaveLength(initialSelections);
  const beforeRetry = attempts.length;
  await retry.click();
  await expect.poll(() => attempts.length).toBeGreaterThan(beforeRetry);
  connected = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => requests.currentCards.acknowledgements.map(body => body.entryId))
    .toContain(requests.currentCards.reservations[0].entryId);
  expect(requests.session.length).toBeGreaterThan(initialSelections);
  expect(requests.currentCards.promotions).toHaveLength(0);
  expect(new Set(attempts).size).toBe(1);
  await answer();
  await expect.poll(() => requests.progressActions.length).toBe(2);
  expect(requests.progressActions.map(body => body.clientEventId).filter(id => id === attempts[0])).toHaveLength(1);
  expect(requests.progressActions[1].target).toMatchObject({ entryId: requests.currentCards.reservations[0].entryId });
});
