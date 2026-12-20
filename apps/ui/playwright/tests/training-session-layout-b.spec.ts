import { expect, test, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test.use({ video: { mode: "on", size: { width: 390, height: 844 } }, hasTouch: true });

async function startFixture(
  page: Page,
  profile: "answer" | "long-idiom" | "recoverable-error" = "answer",
  progress: "dots" | "wave" | "off" = "dots",
  definitionText?: string,
) {
  // Fail closed outside deterministic transport handlers; never use a real account/DB.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile: profile,
    definitionText,
    sessionPlannedTotal: 15,
    settingsOverrides: { training_progress_animation: progress, training_grade_swipe_enabled: true, training_animation_enabled: true },
  });
  await page
    .getByRole("button", {
      name: /^(?:Start training|Training starten|Начать тренировку)$/,
    })
    .click();
}

test.describe("animated swipe preview", () => {

  test("session indicator remains fixed during a real touch drag and cancelled swipe", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
    await startFixture(page);
    for (let i = 0; i < 6; i++) {
      await page.getByRole("button", { name: /Antwoord tonen/i }).click();
      const position = await page.getByTestId("training-session-progress-track").getAttribute("aria-valuenow");
      const learn = page.getByRole("button", { name: /Begin met leren/i });
      if (await learn.isVisible()) await learn.click();
      else await page.getByRole("button", { name: /Goed/i }).click();
      await expect(page.getByTestId("training-session-progress-track")).not.toHaveAttribute("aria-valuenow", position!);
    }
    await page.getByRole("button", { name: /Antwoord tonen/i }).click();
    const rim = page.getByTestId("training-session-progress-track");
    const before = await rim.boundingBox();
    const client = await page.context().newCDPSession(page);
    await page.waitForTimeout(800);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 170, y: 360 }] });
    for (let x = 180; x <= 270; x += 10) {
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: 360 }] });
      await page.waitForTimeout(70);
    }
    await expect(page.getByTestId("training-card-swipe-wrapper")).not.toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
    expect(await rim.boundingBox()).toEqual(before);
    await page.screenshot({ path: testInfo.outputPath("progress-mid-swipe.png") });
    await page.waitForTimeout(900);
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
    expect(await rim.boundingBox()).toEqual(before);
    await expect(page.getByTestId("training-card-swipe-wrapper")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  });
});

test("session progress stays above the card through reveal and accepted next card", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await startFixture(page);
  const rim = page.getByTestId("training-session-progress-track");
  const shell = page.getByTestId("training-sense-card-shell");
  await expect(rim).toBeVisible();
  await expect(rim).toHaveAttribute("data-variant", "dots");
  const before = (await rim.boundingBox())!;
  const card = (await shell.boundingBox())!;
  expect(before.y + before.height).toBeLessThan(card.y);
  expect(before.width).toBeLessThan(card.width);
  expect(await rim.evaluate(el => el.closest('[data-testid="training-card-swipe-wrapper"]'))).toBeNull();
  await page.getByRole("button", { name: /Antwoord tonen|Show answer/i }).click();
  expect(await rim.boundingBox()).toEqual(before);
  const oldPosition = await page.getByTestId("training-session-progress-track").getAttribute("aria-valuenow");
  const learn = page.getByRole("button", { name: /Begin met leren|Start learning/i });
  if (await learn.isVisible()) await learn.click();
  else await page.getByRole("button", { name: /Goed|Good/i }).click();
  await expect(page.getByTestId("training-session-progress-track")).not.toHaveAttribute("aria-valuenow", oldPosition!);
  expect(await rim.boundingBox()).toEqual(before);
  for (let i = 0; i < 5; i++) {
    await page.getByRole("button", { name: /Antwoord tonen|Show answer/i }).click();
    const position = await page.getByTestId("training-session-progress-track").getAttribute("aria-valuenow");
    if (await learn.isVisible()) await learn.click();
    else await page.getByRole("button", { name: /Goed|Good/i }).click();
    await expect(page.getByTestId("training-session-progress-track")).not.toHaveAttribute("aria-valuenow", position!);
    expect(await rim.boundingBox()).toEqual(before);
  }
  await page.screenshot({ path: testInfo.outputPath("quiet-dots-next.png") });
});

const viewports = [
  { name: "phone", width: 390, height: 844, inset: 10, cardWidth: 358 },
  { name: "tablet", width: 834, height: 1112, inset: 40, cardWidth: 760 },
  { name: "desktop", width: 1440, height: 960, inset: 40, cardWidth: 760 },
  { name: "short", width: 1024, height: 600, inset: 10, cardWidth: 760 },
  { name: "narrow", width: 320, height: 568, inset: 10, cardWidth: 288 },
];

for (const viewport of [
  { name: "short", width: 320, height: 568, wordPinned: false },
  { name: "tall", width: 390, height: 844, wordPinned: true },
]) test(`long reading keeps actions pinned on ${viewport.name} screens`, async ({ page }, testInfo) => {
  await page.setViewportSize({width:viewport.width,height:viewport.height});
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await startFixture(page, "long-idiom", "dots",
    ("Vereist of gewenst voor een bepaald doel. Iets is nodig als je het moet gebruiken om verder te kunnen. " +
    "Hoeveel tijd, materiaal of hulp nodig is, hangt af van de taak en de omstandigheden. ").repeat(8));
  const stage = page.getByTestId("training-sense-card-stage");
  await stage.getByRole("button", { name: "Antwoord tonen" }).click();
  const word = stage.getByTestId("sense-card-headword-lockup");
  const dock = stage.getByTestId("training-sense-card-dock");
  const scroll = stage.getByTestId("training-answer-scroll");
  const [wordBefore,dockBefore] = await Promise.all([word.boundingBox(),dock.boundingBox()]);
  await expect(stage.getByTestId("training-question-reminder")).toHaveCount(0);
  const scrollMore = stage.getByRole("button", { name: "Meer kaartinhoud tonen" });
  await expect(scrollMore).toBeVisible();
  await scrollMore.click();
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(10);
  const wordAfter = await word.boundingBox();
  if (viewport.wordPinned) {
    await expect(word).toBeInViewport({ ratio: 1 });
    const firstScroll = await scroll.evaluate(el => el.scrollTop);
    await scrollMore.click();
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(firstScroll + 10);
    expect(await word.boundingBox()).toEqual(wordAfter);
  } else expect(wordAfter!.y).toBeLessThan(wordBefore!.y);
  expect(await dock.boundingBox()).toEqual(dockBefore);
  await expect(dock).toBeInViewport({ratio:1});
  await expect(scroll).toHaveAttribute("data-scroll-top", "faded");
  await page.screenshot({path:testInfo.outputPath(`${viewport.name}-dark-scrolled-translation.png`)});
});

test("History and Settings return to the revealed card, while theme stays app-owned", async ({
  page,
}) => {
  await page.setViewportSize({ width: 834, height: 1112 });
  await startFixture(page);
  const stage = page.getByTestId("training-sense-card-stage");
  await stage.getByRole("button", { name: "Antwoord tonen" }).click();
  const history = page
    .getByTestId("training-session-chrome")
    .getByRole("button", { name: "Geschiedenis" });
  await history.focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: /Geschiedenis sluiten|Close history|Закрыть историю/i })
    .click();
  await expect(stage).toHaveAttribute("data-side", "answer");
  await expect(history).toBeFocused();
  await page
    .getByTestId("app-header")
    .getByRole("button", { name: "Instellingen" })
    .click();
  await page.getByRole("button", { name: "Training", exact: true }).click();
  await expect(stage).toHaveAttribute("data-side", "answer");
  const theme = page
    .getByTestId("app-header")
    .getByRole("button", { name: /Thema:/ });
  const oldLabel = await theme.getAttribute("aria-label");
  await theme.click();
  await expect(theme).not.toHaveAttribute("aria-label", oldLabel!);
  await expect(stage).toHaveAttribute("data-side", "answer");
});

test("failure remains recoverable without exposing rating controls", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await startFixture(page, "recoverable-error");
  const failure = page.getByTestId("training-v2-failure");
  await expect(failure).toBeVisible();
  await expect(page.getByTestId("training-session-chrome")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sessie sluiten" }),
  ).toBeVisible();
  await expect(page.getByTestId("training-sense-card-dock")).toBeHidden();
  await expect(failure.getByRole("button")).toHaveCount(1);
  await expect(failure.getByRole("button", { name: /Opnieuw proberen|Повторить|Try again/i })).toBeEnabled();
  await page.screenshot({
    path: testInfo.outputPath("phone-light-failure.png"),
  });
});

for (const viewport of viewports) {
  for (const theme of ["light", "dark"] as const) {
    test(`real session B: ${viewport.name} ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await startFixture(page);
      const stage = page.getByTestId("training-sense-card-stage");
      await expect(stage).toHaveAttribute("data-side", "face");
      await page.evaluate(() => document.fonts.ready);
      const header = page.getByTestId("app-header");
      const session = page.getByTestId("training-session-chrome");
      await expect(session.getByText("TRAINING", { exact: true })).toHaveCount(
        0,
      );
      await expect(session.getByTestId("training-session-name")).toHaveCSS(
        "font-size",
        viewport.width <= 390 ? "14px" : "16px",
      );
      await expect(session.getByTestId("training-session-name")).toHaveCSS(
        "font-weight",
        "550",
      );
      await expect(
        session.getByRole("button", { name: "Geschiedenis" }),
      ).toBeVisible();
      await expect(
        session.getByRole("button", { name: "Sessie sluiten" }),
      ).toBeVisible();
      if (viewport.width <= 390) {
        await expect(header.getByRole("button", { name: "Instellingen" })).toHaveCount(0);
        await expect(header.getByRole("button", { name: /Thema:/ })).toHaveCount(0);
      } else {
        await expect(
          header.getByRole("button", { name: "Instellingen" }),
        ).toBeVisible();
        await expect(
          header.getByRole("button", { name: /Thema:/ }),
        ).toBeVisible();
      }
      const headerBox = await header.boundingBox();
      const sessionBox = (await session.boundingBox())!;
      const approvedInset = viewport.width >= 768 && viewport.height >= 700 ? 28 : 14;
      const topReference = headerBox ?? (await page.locator("main").boundingBox())!;
      expect(sessionBox.y - topReference.y - (headerBox?.height ?? 0)).toBeCloseTo(
        approvedInset,
        0,
      );
      expect(sessionBox.width).toBe(viewport.cardWidth);
      expect(sessionBox.height).toBe(29);
      for (const side of ["face", "answer"] as const) {
        if (side === "answer")
          await stage.getByRole("button", { name: "Antwoord tonen" }).click();
        const card = (await page
          .getByTestId("training-sense-card-shell")
          .boundingBox())!;
        expect(card.width).toBe(viewport.cardWidth);
        expect(card.x).toBe(sessionBox.x);
        expect(card.y - sessionBox.y - sessionBox.height).toBe(25);
        const dock = (await page
          .getByTestId("training-sense-card-dock")
          .boundingBox())!;
        expect(dock.y + dock.height).toBeLessThanOrEqual(viewport.height);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(viewport.width);
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
        ).toBe(viewport.height);
        expect(
          await page
            .locator("html")
            .evaluate((el) => el.classList.contains("dark")),
        ).toBe(theme === "dark");
        await page.screenshot({
          path: testInfo.outputPath(`${viewport.name}-${theme}-${side}.png`),
        });
      }
      // Closing the session uses its real owner callback and leaves the card stage.
      await session.getByRole("button", { name: "Sessie sluiten" }).click();
      await expect(stage).toBeHidden();
      await expect(page.getByRole("heading", { name: "Training", level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Training (starten|hervatten)$/ })).toBeEnabled();
    });
  }
}

for (const variant of ["wave", "off"] as const) {
 test(`progress preference ${variant} is applied from the account`, async ({page}, testInfo) => {
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await startFixture(page,"answer",variant);
  const progress=page.getByTestId("training-session-progress-track");
  if(variant==="off") await expect(progress).toHaveCount(0);
  else await expect(progress).toHaveAttribute("data-variant",variant);
  if (variant === "off") await expect(page.getByTestId("training-session-position")).toBeVisible();
  else await expect(page.getByTestId("training-session-position")).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath(`progress-${variant}.png`)});
 });
}

test("Appearance switches progress off and to wave without losing the revealed card", async ({page},testInfo)=>{
 await page.setViewportSize({width:834,height:1112});
 await startFixture(page);
 await page.getByRole("button",{name:"Antwoord tonen"}).click();
 await page.getByTestId("app-header").getByRole("button",{name:"Instellingen"}).click();
 await page.locator("nav").getByRole("button",{name:/Uiterlijk|Weergave|Vormgeving/,exact:true}).click();
 const group=page.getByRole("group",{name:"Voortgangsanimatie"});
 await expect(group.getByRole("button",{name:"Draad",exact:true})).toHaveAttribute("aria-pressed","true");
 const saved=page.waitForRequest(request=>request.url().includes('/user_settings') && request.method()==='POST' && request.postDataJSON()?.training_progress_animation==='off');
 await group.getByRole("button",{name:"Uit",exact:true}).click();
 await saved;
 await expect(group.getByRole("button",{name:"Uit",exact:true})).toBeEnabled();
 await page.getByRole("button",{name:"Training",exact:true}).click();
 await expect(page.getByTestId("training-session-progress-track")).toHaveCount(0);
 await expect(page.getByTestId("training-sense-card-stage")).toHaveAttribute("data-side","answer");
 await page.getByTestId("app-header").getByRole("button",{name:"Instellingen"}).click();
 await group.getByRole("button",{name:"Golf",exact:true}).click();
 await expect(group.getByRole("button",{name:"Golf",exact:true})).toBeEnabled();
 await page.screenshot({path:testInfo.outputPath("appearance-progress.png")});
 await page.getByRole("button",{name:"Training",exact:true}).click();
 await expect(page.locator('[data-testid="training-session-progress-track"]:visible')).toHaveAttribute("data-variant","wave");
});
