import { expect, test, type Locator, type Page } from "@playwright/test";
import { rename, rm, writeFile } from "node:fs/promises";
import bundledSpacing from "../../config/article-pair-spacing.json";
import type { CardSpacing } from "../../components/practice/ui/cardSpacing";
import type { PlatformContentNodeV2, PlatformHeadwordGroupV2 } from "../../../../packages/shared/types/platformV2";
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
  const card = await openTrainingCard(page);
  const translation = card.locator(example).filter({ hasText: exampleTranslation });
  await expect(translation).toBeVisible();
  return translation;
}

async function openTrainingCard(page: Page) {
  await page.getByRole("button", { name: "Start training", exact: true }).click();
  const card = page.getByTestId("training-sense-card-stage");
  await card.getByRole("button", { name: "Show answer", exact: true }).click();
  const toggle = card.getByRole("button", { name: "Translate", exact: true });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  return card;
}

async function openLibraryExample(page: Page) {
  const card = await openLibraryCard(page, libraryGroup, "en");
  const translation = card.locator(example).filter({ hasText: exampleTranslation });
  await expect(translation).toBeVisible();
  return translation;
}

async function openLibraryCard(page: Page, group: PlatformHeadwordGroupV2, targetLanguage: "en" | "ru") {
  const entry = group.entries.find(entry => entry.kind === "sense-card")!;
  const { text: headword } = group.header;
  const result = {
    contractVersion: "platform-lookup-v2",
    query: headword,
    request: {
      contentLanguageCode: "nl",
      translationTargetLanguageCode: targetLanguage,
      cardTypeId: "word-to-definition",
      intent: "dictionary-lookup",
    },
    groups: [group],
    page: { selectedTierComplete: true, nextGroupCursor: null },
  };
  await page.route("**/api/library/search", route => route.fulfill({
    json: { ...result, librarySearch: { totalGroups: 1, totalMeanings: 1, matchingEntryIds: [entry.entryId] } },
  }));
  await page.route("**/api/library/category-search", async route => {
    const { group: category } = route.request().postDataJSON();
    await route.fulfill({
      json: {
        groups: [{
          id: category,
          total: 1,
          wordGroupCount: 1,
          items: [{
            headwordGroupId: group.headwordGroupId,
            resultKey: entry.entryId,
            entry: { id: entry.entryId, headword },
            field: { text: headword },
          }],
          page: { hasMore: false, nextCursor: null },
        }],
      },
    });
  });
  await page.route("**/api/library/articles", route => route.fulfill({ json: result }));
  await page.route("**/api/platform/v2/lookup", route => route.request().postDataJSON()?.entryId === entry.entryId
    ? route.fulfill({ json: result })
    : route.fallback());

  await tab(page, "Library").click();
  await page.getByTestId("library-workspace").getByPlaceholder("Find a word…").fill(headword);
  await page.getByTestId(`library-headword-group-${group.headwordGroupId}`).click();
  const card = page.getByTestId("library-sense-card-group");
  await card.getByRole("button", { name: "Translate", exact: true }).click();
  return card;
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

const usageNote = {
  source: "Deze bank staat buiten. In het voorbeeld geeft de plaats aan over welke bank het gaat.",
  translation: "Эта скамейка стоит на улице. В примере место подсказывает, о какой скамейке идёт речь.",
};
const nestedNote = {
  source: "Hier zitten twee mensen naast elkaar.",
  translation: "Здесь два человека сидят рядом.",
};
const comparisonDefinition = {
  source: "Een lange zitplaats voor meer dan één persoon.",
  translation: "Длинное сиденье для нескольких человек.",
};
const comparisonExample = {
  source: "Onze gele bank staat naast de kleine perenboom.",
  translation: "Наша жёлтая скамейка стоит рядом с маленькой грушей.",
};
const personalNote = {
  noteId: "00000000-0000-4000-8000-000000000210",
  ownerUserId: "00000000-0000-4000-8000-000000000211",
  text: "A private reminder to review this word tomorrow.",
  isOwn: true,
  revision: "1",
};

function withUsageNotes(group: PlatformHeadwordGroupV2): PlatformHeadwordGroupV2 {
  const note = (
    contentNodeId: string, text: typeof usageNote, order: number, parentContentNodeId: string | null,
  ): PlatformContentNodeV2 => ({
    contentNodeId,
    parentContentNodeId,
    kind: "usage-note",
    order,
    text: text.source,
    sourceTextFingerprint: contentNodeId,
    translations: [{
      translationId: `${contentNodeId}-translation`,
      text: text.translation,
      targetLanguageCode: "ru",
      status: "ready",
      sourceTextFingerprint: contentNodeId,
      translationPolicyVersion: "attribution-fixture-v1",
    }],
  });
  return {
    ...group,
    header: { ...group.header, text: "bank" },
    entries: group.entries.map(entry => entry.kind === "sense-card" ? {
      ...entry,
      translation: entry.translation && { ...entry.translation, text: "скамейка", targetLanguageCode: "ru" },
      noteMaterial: [personalNote],
      contentNodes: [
        ...entry.contentNodes.map(node => {
          const text = node.kind === "definition" ? comparisonDefinition : comparisonExample;
          return {
            ...node,
            text: text.source,
            translations: [{
              translationId: `${node.contentNodeId}-translation`,
              text: text.translation,
              targetLanguageCode: "ru",
              status: "ready" as const,
              sourceTextFingerprint: node.sourceTextFingerprint,
              translationPolicyVersion: "attribution-fixture-v1",
            }],
          };
        }),
        note("usage-note", usageNote, 2, null),
        note("nested-usage-note", nestedNote, 3, `example-${entry.entryId}`),
      ],
    } : entry),
  };
}

async function expectUsageNotes(card: Locator) {
  const text = (value: string) => card.getByText(value, { exact: true });
  const color = (value: string) => text(value).evaluate(element => getComputedStyle(element).color);
  const sourceColor = await color(comparisonExample.source);
  const translationColor = await color(comparisonExample.translation);
  expect(sourceColor).not.toBe(await color(comparisonDefinition.source));
  expect(sourceColor).not.toBe(translationColor);

  for (const [note, size] of [[usageNote, "24px"], [nestedNote, "26px"]] as const) {
    const source = text(note.source);
    const translation = text(note.translation);
    await expect(source).toBeVisible();
    await expect(translation).toBeVisible();
    await expect(source).toHaveCSS("color", sourceColor);
    await expect(source).toHaveCSS("font-weight", "500");
    await expect(translation).toHaveCSS("color", translationColor);
    await expect(translation).toHaveCSS("font-weight", "400");
    await expect(source).toHaveCSS("font-size", size);
    await expect(translation).toHaveCSS("font-size", size);
  }

  const ownNote = card.locator('[data-note-origin="own"]');
  const ownText = ownNote.getByText(personalNote.text, { exact: true });
  await expect(ownText).toBeVisible();
  await expect(ownText).toHaveCSS("font-size", "24px");
  await expect(ownText).toHaveCSS("font-weight", "400");
  await expect(ownNote.locator('[data-content-translation]')).toHaveCount(0);
}

test("dictionary usage notes separate source and translation in Library and Training", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.route("**/api/library/entries/*/note-material", route => route.fulfill({
    json: { entryId: new URL(route.request().url()).pathname.split("/").at(-2), notes: [personalNote] },
  }));
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false,
    userId: personalNote.ownerUserId,
    useUuidEntryIds: true,
    visualProfile: "answer",
    transformLookupGroup: withUsageNotes,
    settingsOverrides: {
      practice_palette: "indigo",
      translation_lang: "ru",
      reading_size_desktop: "extra",
      reading_size_phone: "extra",
      preferences: { onboardingLanguage: "en" },
    },
  });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  const library = await openLibraryCard(page, withUsageNotes(libraryGroup), "ru");
  const notesSection = library.locator('[data-section="notes"]');
  const toggle = notesSection.getByRole("button").first();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(notesSection.locator('[aria-hidden="true"]').filter({hasText: usageNote.source})).toHaveCount(1);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(notesSection.getByText(usageNote.translation, { exact: true })).toBeVisible();
  await expectUsageNotes(library);

  await tab(page, "Training").press("Enter");
  const training = await openTrainingCard(page);
  await expect(training.getByText(usageNote.source, { exact: true })).toHaveCount(0);
  const fullArticle = training.getByRole("button", { name: "Full article" });
  await fullArticle.click();
  const article = page.getByTestId("library-sense-card-group");
  const trainingToggle = article.locator('[data-section="notes"] h3 button').first();
  await expect(trainingToggle).toHaveAttribute("aria-expanded", "false");
  await trainingToggle.click();
  await expectUsageNotes(article);
  await page.getByRole("dialog", { name: "Word details" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(fullArticle).toBeFocused();
  await expect(training).toHaveAttribute("data-side", "answer");
});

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

    // Finish restoring the first document before requesting another reload.
    await expect(page.getByTestId("training-bootstrap-shell")).toHaveCount(0);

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

for (const mobile of [false, true]) for (const multiple of [false, true]) {
  test(`Lexical groups match example typography and rails on ${mobile ? "phone" : "desktop"} with ${multiple ? "distinct cues" : "one label"}`, async ({ page }) => {
    await openHome(page, mobile ? "airy" : "balanced", mobile ? "large" : "normal", mobile);
    const group = structuredClone(libraryGroup);
    const entry = group.entries.find(item => item.kind === "sense-card")!;
    entry.wordDetails = {
      entryId: entry.entryId, lexicalRelations: [], labels: [], grammarNotes: [], usageNotes: [],
      pronunciationNotes: [], forms: [], references: [],
      lexical: {
        referenceOnly: false,
        variants: [{
          condition: "active", label: "Use the auxiliary for this sense.", excludedExercises: [],
          forms: { present_ik: ["loop"], present_hij: ["loopt"], auxiliary: ["hebben"] },
        }],
        relations: [{ kind: "synonym", text: "alpha" }, { kind: "antonym", text: "beta" }],
      },
    };
    if (multiple) {
      const variants = entry.wordDetails.lexical!.variants;
      variants.push({ ...variants[0], condition: "other", label: "Use this form in a second context." });
    }
    const card = await openLibraryCard(page, group, "en");
    const exampleSection = card.locator('[data-section="examples"]').first();
    const compare = async (actual: Locator, reference: Locator, properties: string[]) => {
      const styles = (element: Locator) => element.evaluate((node, names) => {
        const css = getComputedStyle(node);
        return Object.fromEntries(names.map(name => [name, css.getPropertyValue(name)]));
      }, properties);
      await expect(actual).toBeVisible();
      expect(await styles(actual)).toEqual(await styles(reference));
    };
    const typography = ["font-family", "font-size", "font-style", "font-weight", "line-height", "color", "letter-spacing"];
    const forms = card.locator("[data-lexical-variants]").first();
    const summary = card.locator('[data-shared-forms="summary"]');
    const body = card.locator('[data-shared-forms="body"]');
    await expect(summary.locator('[data-lexical-form="present_ik"]')).toContainText("loop");
    await expect(summary.locator('[data-lexical-form="present_hij"]')).toContainText("loopt");
    const toggle = summary.getByRole("button");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(body.getByRole("table")).toBeVisible();
    await expect(body.locator('[data-lexical-form="auxiliary"]')).toHaveText(/hebben/);
    // Identical forms belong to the headword. Only differing usage cues
    // need a second disclosure, and practice controls belong to Training.
    if (multiple) {
      const heading = forms.getByRole("button", { name: "Usage" });
      await compare(heading, exampleSection.locator("h3"), [...typography, "text-transform", "gap"]);
      await heading.click();
      await expect(heading).toHaveAttribute("aria-expanded", "true");
      const cues = forms.locator("[data-lexical-condition]");
      await expect(cues).toHaveText(["Use the auxiliary for this sense.", "Use this form in a second context."]);
      await expect(cues.first()).toBeVisible();
      await expect(cues.last()).toBeVisible();
      await expect(forms.locator("[data-lexical-form]")).toHaveCount(0);
    } else {
      await expect(forms).toHaveCount(0);
    }
    await expect(card.getByRole("button", { name: "Practice forms" })).toHaveCount(0);
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(body.getByRole("table")).toBeHidden();
    await expect(summary).toBeVisible();
    for (const kind of ["synonym", "antonym"]) {
      const section = card.locator(`[data-relation="${kind}"]`).first();
      await compare(section.locator("h3"), exampleSection.locator("h3"), [...typography, "gap", "margin-bottom"]);
      const item = section.locator("[data-lexical-relation]");
      const exampleNode = exampleSection.locator('[data-kind="example"]').first();
      await compare(item, exampleNode, ["padding-inline-start", "padding-block-start", "border-inline-start-width"]);
      await compare(item.getByText(kind === "synonym" ? "alpha" : "beta"), exampleNode.locator("p").first(), typography);
    }
    if (mobile) await card.getByRole("button", { name: "Close", exact: true }).click();
    await tab(page, "Training").press("Enter");
    await openTrainingExample(page);
  });
}

for (const mobile of [false, true]) {
  test(`Pinned verb forms reveal the table after scrolling on ${mobile ? "phone" : "desktop"}`, async ({ page }) => {
    await openHome(page, "balanced", "normal", mobile);
    await page.setViewportSize(mobile ? {width: 390, height: 650} : {width: 1280, height: 550});
    const group = structuredClone(libraryGroup);
    const entry = group.entries.find(item => item.kind === "sense-card")!;
    entry.wordDetails = {
      entryId: entry.entryId, lexicalRelations: [], labels: [], grammarNotes: [], usageNotes: [],
      pronunciationNotes: [], forms: [], references: [],
      lexical: {
        referenceOnly: false, relations: [],
        variants: [{
          condition: "active", label: "Active", excludedExercises: [],
          forms: {
            past_singular: ["liep"], past_participle: ["gelopen"], past_plural: ["liepen"],
            present_ik: ["loop"], present_jij: ["loopt"], present_hij: ["loopt"], present_wij: ["lopen"],
          },
        }],
      },
    };
    const card = await openLibraryCard(page, group, "en");
    const region = card.getByTestId("library-sense-card-scroll-region");
    const toggle = card.locator('[data-shared-forms="summary"] button');
    const firstForm = region.locator('[data-lexical-form="present_ik"]');
    for (const target of [toggle.locator("svg"), toggle.getByText("liep", {exact: true})]) {
      await region.evaluate(node => { node.scrollTop = node.scrollHeight; });
      expect(await region.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
      await target.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(firstForm).toBeInViewport();
      await target.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(firstForm).not.toBeInViewport();
    }
  });
}
