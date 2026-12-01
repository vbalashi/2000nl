import { expect, test, type Locator, type Page } from "@playwright/test";
import { rename, rm, writeFile } from "node:fs/promises";
import bundledSpacing from "../../config/article-pair-spacing.json";
import type { CardSpacing } from "../../components/practice/ui/cardSpacing";
import type { PlatformHeadwordGroupV2 } from "../../../../packages/shared/types/platformV2";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildTrainingVisualFixtureBundle } from "../support/trainingVisualFixtureProfile";

const exampleTranslation = "Mila and Noor watched a film together from the sofa.";
const example = '[data-content-kind="example"] p[data-content-translation="true"]';
const libraryEntryId = "00000000-0000-4000-8000-000000000209";
const libraryGroup = withTranslatedExample(
  buildTrainingVisualFixtureBundle("answer", [{ id: libraryEntryId }]).lookupGroups[libraryEntryId],
);

function withTranslatedExample(group: PlatformHeadwordGroupV2): PlatformHeadwordGroupV2 {
  return {
    ...group,
    entries: group.entries.map(entry => entry.kind === "sense-card" ? {
      ...entry,
      contentNodes: entry.contentNodes.map(node => node.kind === "example" ? {
        ...node,
        translations: [{
          translationId: "example-translation",
          text: exampleTranslation,
          targetLanguageCode: "en",
          status: "ready",
          sourceTextFingerprint: node.sourceTextFingerprint,
          translationPolicyVersion: "attribution-fixture-v1",
        }],
      } : node),
    } : entry),
  };
}

async function openHome(page: Page, spacing: CardSpacing, size: "normal" | "large", mobile = false) {
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false,
    visualProfile: "answer",
    transformLookupGroup: withTranslatedExample,
    settingsOverrides: {
      card_spacing: spacing,
      reading_size_desktop: size,
      reading_size_phone: size,
      preferences: { onboardingLanguage: "en" },
    },
  });
}

function tab(page: Page, name: "Library" | "Training") {
  return page.getByRole("button", { name, exact: true })
    .and(page.locator('[data-app-primary-navigation="desktop"] button, [data-app-mobile-navigation="tabs"] button'));
}

async function openTrainingExample(page: Page) {
  await page.getByRole("button", { name: "Start training", exact: true }).click();
  const card = page.getByTestId("training-sense-card-stage");
  await card.getByRole("button", { name: "Show answer", exact: true }).click();
  await card.getByRole("button", { name: "Translate", exact: true }).click();
  const translation = card.locator(example).filter({ hasText: exampleTranslation });
  await expect(translation).toBeVisible();
  return translation;
}

async function openLibraryExample(page: Page) {
  const result = {
    contractVersion: "platform-lookup-v2",
    query: "bank",
    request: {
      contentLanguageCode: "nl",
      translationTargetLanguageCode: "en",
      cardTypeId: "word-to-definition",
      intent: "dictionary-lookup",
    },
    groups: [libraryGroup],
    page: { selectedTierComplete: true, nextGroupCursor: null },
  };
  await page.route("**/api/library/search", route => route.fulfill({
    json: { ...result, librarySearch: { totalGroups: 1, totalMeanings: 1, matchingEntryIds: [libraryEntryId] } },
  }));
  await page.route("**/api/library/category-search", async route => {
    const { group } = route.request().postDataJSON();
    await route.fulfill({
      json: {
        groups: [{
          id: group,
          total: 1,
          wordGroupCount: 1,
          items: [{
            headwordGroupId: libraryGroup.headwordGroupId,
            resultKey: libraryEntryId,
            entry: { id: libraryEntryId, headword: "bank" },
            field: { text: "bank" },
          }],
          page: { hasMore: false, nextCursor: null },
        }],
      },
    });
  });
  await page.route("**/api/library/articles", route => route.fulfill({ json: result }));
  await page.route("**/api/platform/v2/lookup", route => route.request().postDataJSON()?.entryId === libraryEntryId
    ? route.fulfill({ json: result })
    : route.fallback());

  await tab(page, "Library").click();
  await page.getByTestId("library-workspace").getByPlaceholder("Find a word…").fill("bank");
  await page.getByTestId(`library-headword-group-${libraryGroup.headwordGroupId}`).click();
  const card = page.getByTestId("library-sense-card-group");
  await card.getByRole("button", { name: "Translate", exact: true }).click();
  const translation = card.locator(example).filter({ hasText: exampleTranslation });
  await expect(translation).toBeVisible();
  return translation;
}

async function expectExampleGap(translation: Locator, gap: number, mobile: boolean) {
  await expect(translation).toHaveCSS("margin-top", `${gap}px`);
  if (!mobile) return;

  await translation.scrollIntoViewIfNeeded();
  await expect(translation).toBeInViewport({ ratio: 1 });
  const geometry = await translation.evaluate(element => {
    const source = element.closest('[data-content-kind="example"]')!.querySelector("p")!;
    const sourceBounds = source.getBoundingClientRect();
    const translationBounds = element.getBoundingClientRect();
    return {
      gap: translationBounds.top - sourceBounds.bottom,
      sourceHeight: sourceBounds.height,
      translationHeight: translationBounds.height,
    };
  });
  expect(geometry.sourceHeight).toBeGreaterThan(0);
  expect(geometry.translationHeight).toBeGreaterThan(0);
  expect(geometry.gap).toBeCloseTo(gap, 1);
}

for (const [spacing, size, scale, mobile] of [
  ["balanced", "normal", 1, false],
  ["airy", "large", 1.25, true],
] as const) {
  test(`Library and Training scale the bundled ${spacing} article gap`, async ({ page }) => {
    await openHome(page, spacing, size, mobile);
    await expect(page.locator("html")).toHaveCSS(`--article-pair-spacing-${spacing}`, String(bundledSpacing[spacing]));
    const gap = bundledSpacing[spacing] * scale;
    await expectExampleGap(await openLibraryExample(page), gap, mobile);
    if (mobile) await page.getByTestId("library-sense-card-group").getByRole("button", { name: "Close", exact: true }).click();
    await tab(page, "Training").press("Enter");
    await expectExampleGap(await openTrainingExample(page), gap, mobile);
  });
}

test("live publication changes new documents and keeps the open Training answer stable", async ({ page, context }) => {
  const file = process.env.PLAYWRIGHT_ARTICLE_PAIR_SPACING_FILE;
  test.skip(!file, "Use a dedicated server and writable test override file.");
  if (!file) return;

  const publish = async (json: string) => {
    await writeFile(`${file}.tmp`, json);
    await rename(`${file}.tmp`, file);
  };
  try {
    await openHome(page, "balanced", "normal");
    const openAnswer = await openTrainingExample(page);
    await expect(openAnswer).toHaveCSS("margin-top", `${bundledSpacing.balanced}px`);
    const originalElement = await openAnswer.elementHandle();

    await publish('{"balanced":11,"airy":0}');
    const newTab = await context.newPage();
    await openHome(newTab, "airy", "large");
    await expect(await openLibraryExample(newTab)).toHaveCSS("margin-top", "0px");
    await tab(newTab, "Training").click();
    await expect(await openTrainingExample(newTab)).toHaveCSS("margin-top", "0px");

    await expect(openAnswer).toHaveCSS("margin-top", `${bundledSpacing.balanced}px`);
    expect(await originalElement?.evaluate(element => element.isConnected)).toBe(true);

    // Reloading an open document adopts the new publication.
    await page.reload();
    await expect(page.locator("html")).toHaveCSS("--article-pair-spacing-balanced", "11");

    // Invalid replacement falls back as a pair, without affecting the other tab.
    await publish('{"balanced":11,"airy":2.5}');
    await page.reload();
    await expect(page.locator("html")).toHaveCSS("--article-pair-spacing-balanced", String(bundledSpacing.balanced));
    await expect(page.locator("html")).toHaveCSS("--article-pair-spacing-airy", String(bundledSpacing.airy));
    await expect(newTab.getByTestId("training-sense-card-stage").locator(example)).toHaveCSS("margin-top", "0px");
  } finally {
    await rm(file, { force: true });
  }
});
