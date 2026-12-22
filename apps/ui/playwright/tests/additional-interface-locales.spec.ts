import { expect, test, type Locator, type Page } from "@playwright/test";
import { getInterfaceSnapshot } from "../../lib/i18n/runtime";
import { formatLibraryCounts } from "../../lib/platform/libraryCountLabel";
import { formatUiCount } from "../../lib/uiMessages";
import { multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const locales = [
  { code: "es", name: "Español", direction: "ltr" },
  { code: "fr", name: "Français", direction: "ltr" },
  { code: "de", name: "Deutsch", direction: "ltr" },
  { code: "tr", name: "Türkçe", direction: "ltr" },
  { code: "ar", name: "العربية", direction: "rtl", font: /Noto Sans Arabic/ },
  { code: "fa", name: "فارسی", direction: "rtl", font: /Noto Sans Arabic/ },
  { code: "ti", name: "ትግርኛ", direction: "ltr", font: /Noto Sans Ethiopic/ },
] as const;

const viewports = [
  { width: 320, height: 700 },
  { width: 1440, height: 1000 },
];

const tourHeading = '[data-training-hotkeys-suspended="true"] h2';

async function captureViewport(page: Page, path: string) {
  await page.screenshot({ path, style: "nextjs-portal { display: none; }" });
}

async function expectNamesFit(page: Page, ...labels: Locator[]) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const width = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect.soft(Math.max(width.document, width.body), "document width")
    .toBeLessThanOrEqual(width.viewport + 1);
  for (const label of labels) {
    await expect(label).toBeVisible();
    await expect.poll(() => label.evaluate(element => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const violations: string[] = [];
      const bounds = element.getBoundingClientRect();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent?.trim();
        if (!text || !node.parentElement) continue;
        if (getComputedStyle(node.parentElement).visibility !== "visible") continue;
        range.selectNodeContents(node);
        let left = Math.max(0, bounds.left);
        let right = Math.min(window.innerWidth, bounds.right);
        let top = -Infinity;
        let bottom = Infinity;
        for (let parent: HTMLElement | null = node.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          const box = parent.getBoundingClientRect();
          if (style.overflowX !== "visible") {
            left = Math.max(left, box.left + parent.clientLeft);
            right = Math.min(right, box.left + parent.clientLeft + parent.clientWidth);
          }
          if (style.overflowY === "hidden" || style.overflowY === "clip") {
            top = Math.max(top, box.top + parent.clientTop);
            bottom = Math.min(bottom, box.top + parent.clientTop + parent.clientHeight);
          }
          // Native popovers and modal dialogs escape ancestor overflow in the top layer.
          if (parent.matches(":popover-open, :modal")) {
            top = Math.max(top, 0);
            bottom = Math.min(bottom, window.innerHeight);
            break;
          }
        }
        if ([...range.getClientRects()].some(rect =>
          rect.left < left - 2 || rect.right > right + 2 || rect.top < top - 3 || rect.bottom > bottom + 3)) {
          violations.push(text);
        }
      }
      return violations;
    }), { message: `text clipping in ${label}`, timeout: 2000 }).toEqual([]);
  }
}

async function expectBundledFont(page: Page, selector: string, family: RegExp, allGlyphs = false) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument");
    const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId });
    const rendered = fonts.filter(font => font.glyphCount > 0);
    expect(rendered, `font rendering ${selector}`).toEqual(expect.arrayContaining([
      expect.objectContaining({ familyName: expect.stringMatching(family), isCustomFont: true }),
    ]));
    if (allGlyphs) {
      expect(rendered.filter(font => !font.isCustomFont || !family.test(font.familyName)),
        `fallback fonts rendering ${selector}`).toEqual([]);
    }
  } finally {
    await session.detach();
  }
}

async function installLibraryFixture(page: Page) {
  await page.route("**/api/library/search", async route => {
    const request = route.request().postDataJSON();
    await route.fulfill({ json: {
      contractVersion: "platform-lookup-v2",
      query: request.query ?? "",
      request: {
        contentLanguageCode: request.contentLanguageCode,
        translationTargetLanguageCode: request.translationTargetLanguageCode,
        cardTypeId: request.cardTypeId,
        intent: request.intent,
      },
      groups: [multiSenseBankGroup],
      page: { selectedTierComplete: true, nextGroupCursor: null },
      librarySearch: {
        totalGroups: 1,
        totalMeanings: 2,
        matchingEntryIds: multiSenseBankGroup.entries.map(entry =>
          entry.kind === "sense-card" ? entry.entryId : entry.crossReferenceId),
      },
    } });
  });
}

for (const locale of locales) {
  test(`${locale.code} is selectable in onboarding and applies immediately`, async ({ page, browserName }, info) => {
    const { catalogs } = getInterfaceSnapshot();
    const copy = catalogs[locale.code];
    expect(copy, `${locale.code} catalog is bundled`).toBeDefined();
    expect(copy.tour.interfaceTitle).not.toBe(catalogs.en.tour.interfaceTitle);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      devTestLogin: false,
      visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: false, onboardingLanguage: "en" } },
    });
    await expect(page.getByRole("heading", { name: catalogs.en.tour.interfaceTitle }))
      .toBeVisible({ timeout: 20_000 });
    await page.locator('[data-onboarding="interface"]').click();
    await page.getByRole("menuitem", { name: locale.name, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", locale.code);
    await expect(page.locator("html")).toHaveAttribute("dir", locale.direction);
    await expect.poll(() => page.evaluate(() => localStorage.getItem("onboarding_language")))
      .toBe(locale.code);
    const guide = page.locator('[data-training-hotkeys-suspended="true"]');
    const heading = guide.getByRole("heading", { name: copy.tour.interfaceTitle, exact: true });
    const next = guide.getByRole("button", { name: copy.tour.continue, exact: true });
    await expectNamesFit(page, heading, next,
      guide.getByText(copy.tour.interfaceBody, { exact: true }),
      guide.getByText(copy.tour.pauseIntro, { exact: true }));
    if ("font" in locale && browserName === "chromium") {
      await expectBundledFont(page, tourHeading, locale.font);
    }
    await captureViewport(page, info.outputPath(`${locale.code}-390-onboarding.png`));
    await next.click();
    await expect(page.getByRole("heading", { name: copy.tour.translationTitle, exact: true })).toBeVisible();
  });

  for (const viewport of viewports) {
    test(`${locale.code} settings, library and training fit at ${viewport.width}px`, async ({ page, browserName }, info) => {
      const { catalogs } = getInterfaceSnapshot();
      const copy = catalogs[locale.code];
      expect(copy, `${locale.code} catalog is bundled`).toBeDefined();
      expect(copy.ui.settings.title).not.toBe(catalogs.en.ui.settings.title);
      expect(copy.ui.library.searchPlaceholder).not.toBe(catalogs.en.ui.library.searchPlaceholder);
      expect(copy.senseCard.answer.show).not.toBe(catalogs.en.senseCard.answer.show);

      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await setupAuthenticatedTrainingAttributionPage(page, 0, {
        devTestLogin: false,
        visualProfile: "answer",
        settingsOverrides: { preferences: { onboardingLanguage: locale.code } },
      });
      await expect(page.locator("html")).toHaveAttribute("lang", locale.code, { timeout: 20_000 });
      await expect(page.locator("html")).toHaveAttribute("dir", locale.direction);

      const primaryNav = page.getByRole("navigation", { name: copy.ui.navigation.primary, exact: true });
      await expect(primaryNav).toBeVisible();
      await expectNamesFit(page, ...await primaryNav.getByRole("button").all());
      if (locale.code === "tr" && viewport.width === 320 && browserName === "chromium") {
        await expect(primaryNav.getByRole("button", { name: copy.features.wordProgress.map.progress, exact: true }))
          .toContainText("İ");
        await expectBundledFont(page, '[data-app-mobile-navigation="tabs"] [data-onboarding="nav-statistics"]',
          /Inter/, true);
      }

      const settings = copy.ui.settings;
      const settingsButton = page.locator('[data-tour="settings-button"]');
      await settingsButton.click();
      await expect(page.getByRole("heading", { name: settings.title, exact: true, level: 1 })).toBeVisible();
      const settingsNav = page.getByRole("navigation", {
        name: viewport.width < 700 ? settings.mobileSections : settings.sections,
        exact: true,
      });
      const languages = settingsNav.getByRole("button", { name: settings.languages, exact: true });
      await expect(languages).toBeVisible();
      for (const section of await settingsNav.getByRole("button").all()) {
        await section.scrollIntoViewIfNeeded();
        await expectNamesFit(page, section);
      }
      await languages.click();
      const picker = page.getByRole("button", { name: settings.interfaceLanguage, exact: true });
      await expect(picker).toHaveText(locale.name);
      await expectNamesFit(page, picker);
      await picker.click();
      const localeMenu = page.getByRole("menu", { name: settings.interfaceLanguage, exact: true });
      await expect(localeMenu.getByRole("menuitem", { name: locale.name, exact: true })).toBeVisible();
      await expect(localeMenu.getByRole("menuitem")).toHaveCount(Object.keys(catalogs).length);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: `? ${settings.translationLanguage}`, exact: true }).click();
      const attribution = page.getByText(settings.translationAttribution, { exact: true });
      await expectNamesFit(page, attribution);
      await captureViewport(page, info.outputPath(`${locale.code}-${viewport.width}-settings.png`));
      await page.keyboard.press("Escape");
      await settingsButton.click();

      await installLibraryFixture(page);
      await page.getByRole("button", { name: copy.ui.navigation.library, exact: true }).click();
      const query = page.getByPlaceholder(copy.ui.library.searchPlaceholder, { exact: true });
      await expect(query).toBeVisible();
      const row = page.getByTestId("library-headword-group-row").first();
      const libraryWord = row.locator('[lang="nl"]');
      await expect(libraryWord).toContainText(/\bbank\b/);
      await expect(libraryWord).toHaveCSS("direction", "ltr");
      const articleCount = page.getByRole("button", {
        name: formatUiCount(locale.code, 1, copy.ui.librarySearch, "articleCount"),
        exact: true,
      });
      await expectNamesFit(page, row.getByRole("button"), articleCount);
      await articleCount.click();
      const totals = formatLibraryCounts(locale.code, 1, 2);
      await expectNamesFit(page, page.getByRole("menu", { name: totals, exact: true })
        .getByText(totals, { exact: true }));
      await page.keyboard.press("Escape");
      await captureViewport(page, info.outputPath(`${locale.code}-${viewport.width}-library.png`));

      await page.getByRole("button", { name: copy.ui.navigation.training, exact: true })
        .and(page.locator('[data-onboarding="nav-training"]')).click();
      const launch = page.locator('[data-onboarding="launch"]');
      await expectNamesFit(page, launch);
      await launch.click();
      const card = page.getByTestId("training-sense-card-v2");
      await expect(card).toBeVisible();
      const showAnswer = page.getByRole("button", { name: copy.senseCard.answer.show, exact: true });
      await expectNamesFit(page, showAnswer);
      await showAnswer.click();
      const rating = page.getByRole("group", { name: copy.senseCard.sections.reviewPrompt, exact: true });
      await expect(rating.getByRole("button", { name: copy.senseCard.review.success, exact: true })).toBeVisible();
      const headword = card.getByRole("heading", { name: "bank", exact: true });
      const definition = card.getByText("een zitmeubel voor meerdere mensen", { exact: true });
      await expectNamesFit(page, headword, definition, ...await rating.getByRole("button").all());
      await expect(headword).toHaveCSS("direction", "ltr");
      await expect(definition).toHaveCSS("direction", "ltr");
      await captureViewport(page, info.outputPath(`${locale.code}-${viewport.width}-training.png`));
    });
  }
}
