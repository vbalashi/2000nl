import { expect, test } from "@playwright/test";
import type { AssistantImportSource } from "../../lib/platform/personalCardAssistantContract";
import { getInterfaceCatalog } from "../../lib/i18n/catalog";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const firstSentence = "De fietser zet zijn fiets naast de brug.";
const lastSentence = "Het plein blijft leeg.";
const passage = [firstSentence, lastSentence].join(" ");
const candidates = [
  { word: "fietser", definition: "Iemand die op een fiets rijdt.", example: firstSentence },
  { word: "brug", definition: "Een verbinding over het water.", example: firstSentence },
  { word: "plein", definition: "Een open ruimte in een stad.", example: lastSentence },
];
const unavailableQuestion = "Pick words from this article: https://example.test/missing-article";
const subtitleTitle = "Cycling in town";
const collectionName = "Dutch cycling vocabulary";
const collectionId = "68100000-0000-4000-8000-000000000910";
const savedId = "68100000-0000-4000-8000-000000000911";
const sources: { source: string; question: string; importSource?: AssistantImportSource }[] = [
  { source: "a passage", question: `Pick words for my cards from this passage: ${passage}` },
  { source: "an article link", question: "Pick words from this article: https://example.test/cycling-in-town" },
  { source: "SRT subtitles", importSource: { kind: "subtitles" },
    question: `1
00:00:01,000 --> 00:00:04,000
<i>${firstSentence}</i>

2
00:00:05,000 --> 00:00:07,000
${lastSentence}` },
  { source: "WebVTT subtitles", importSource: { kind: "subtitles", title: subtitleTitle, platform: "youtube" },
    question: `WEBVTT
Title: ${subtitleTitle}
Source: YouTube

00:00:01.000 --> 00:00:04.000
<v Noor>${firstSentence}</v>

00:00:05.000 --> 00:00:07.000
${lastSentence}` },
];
const cases = [390, 1240].flatMap(width => sources.map(input => ({ ...input, width })));
const revisedHeadword = "wielrijder";
const sourceLabels = {
  video: "aa100000-0000-4000-8000-000000000003",
  subtitles: "aa100000-0000-4000-8000-000000000004",
  youtube: "aa100000-0000-4000-8000-000000000005",
};
const revisedDefinition = "Iemand die zich met de fiets verplaatst.";

for (const { width, source, question, importSource } of cases) {
  test(`Import only checked words from ${source} into editable personal drafts at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const questions: string[] = [];
    const labels = getInterfaceCatalog("en").features.personalAssistant;
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      const submitted = route.request().postDataJSON().question;
      questions.push(submitted);
      if (submitted === unavailableQuestion) {
        return route.fulfill({ json: { mode: "provider", message: labels.articleUnavailable, suggestions: [], searched: false, outOfScope: true } });
      }
      expect(submitted).toBe(question);
      return route.fulfill({ json: {
        mode: "provider", message: labels.passageChoose, suggestions: [], searched: false,
        passageDrafts: candidates, importSource,
      } });
    });
    const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
      newCollectionEntry: importSource ? { id: savedId, headword: revisedHeadword, definition: revisedDefinition } : undefined,
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    const cardWrites: string[] = [];
    await page.route("**/rpc/save_personal_article_v2", route => {
      cardWrites.push(route.request().url());
      return route.abort();
    });

    const importedWords: string[] = [];
    const collectionReads: string[] = [];
    const labelNames: (keyof typeof sourceLabels)[] = ["video", "subtitles"];
    if (importSource?.platform) labelNames.push(importSource.platform);
    const labelText = [getInterfaceCatalog("en").features.libraryOrganization.labels, ...labelNames].join(" · ");
    if (importSource) {
      await page.route("**/rpc/save_imported_personal_article_v1", route => {
        const body = route.request().postDataJSON();
        importedWords.push(body.p_headword);
        expect(body.p_senses[0]).toMatchObject({ definition: revisedDefinition,
          fields: [{ kind: "example", text: firstSentence }] });
        expect(body.p_import).toMatchObject({ importId: expect.stringMatching(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i), itemKey: candidates[0].word, source: "subtitles", name: collectionName });
        expect(body.p_import.platform).toBe(importSource.platform);
        return route.fulfill({ json: { ids: [savedId], revision: "a".repeat(64),
          importCollection: { id: collectionId, name: collectionName, labelNames, labelIds: labelNames.map(name => sourceLabels[name]) } } });
      });
      await page.route("**/rpc/get_available_word_lists", route => {
        if (!importedWords.length || route.request().postDataJSON().p_list_type !== "user") return route.fallback();
        return route.fulfill({ json: [{ id: collectionId, name: collectionName, language_code: "nl",
          user_word_list_items: [{ count: 1 }] }] });
      });
      page.on("request", request => {
        if (request.method() !== "POST" || !/\/api\/(library\/(articles|category-search|search)|platform\/v2\/lookup)$/.test(request.url())) return;
        const material = request.postDataJSON()?.material;
        if (material?.kind === "collection") collectionReads.push(material.id);
      });
    }

    await page.getByRole("button", { name: "Statistics", exact: true }).click();
    await page.locator('[data-tour="global-assistant"]:visible').last().click();
    const chat = page.locator("#global-assistant-panel");
    const composer = chat.getByRole("textbox", { name: "Message to the assistant" });
    const open = chat.getByRole("button", { name: "Open selected drafts", exact: true });
    if (source === "an article link") {
      await composer.fill(unavailableQuestion);
      await composer.press("Enter");
      await expect(chat.getByText(labels.articleUnavailable, { exact: true })).toBeVisible();
      await expect(chat.getByRole("checkbox")).toHaveCount(0);
      await expect(open).toHaveCount(0);
      await expect(composer).toBeEditable();
      await page.screenshot({ path: info.outputPath("unavailable-article.png") });
      expect(cardWrites).toEqual([]);
    }
    await composer.fill(question);
    await composer.press("Enter");
    await expect(open).toBeDisabled();
    await expect(chat.getByRole("checkbox")).toHaveCount(candidates.length);
    if (importSource) {
      const name = chat.getByRole("textbox", { name: "Collection name", exact: true });
      if (importSource.title) await expect(name).toHaveValue(importSource.title);
      else await expect(name).not.toHaveValue("");
      await expect(chat.getByText(labelText, { exact: true })).toBeVisible();
    }
    const middle = chat.getByRole("checkbox", { name: "brug", exact: true });
    await middle.check();
    await expect(open).toBeEnabled();
    await middle.uncheck();
    await expect(open).toBeDisabled();
    for (const { word } of candidates) {
      const row = chat.getByRole("checkbox", { name: word, exact: true });
      await expect(row).not.toBeChecked();
      await row.check();
    }
    await middle.uncheck();
    if (importSource) {
      const name = chat.getByRole("textbox", { name: "Collection name", exact: true });
      await name.fill(" ");
      await expect(open).toBeDisabled();
      await name.fill(collectionName);
    }
    await expect(open).toBeEnabled();
    await open.scrollIntoViewIfNeeded();
    await expect(open).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({ path: info.outputPath("selected-words.png") });
    expect(cardWrites).toEqual([]);
    await open.click();

    const main = page.getByRole("main");
    const save = main.getByRole("button", { name: "Save meaning", exact: true });
    await expect(save).toBeVisible();
    await expect(main.getByText(candidates[0].example, { exact: true })).toBeVisible();
    await main.getByRole("button", { name: "Edit definition", exact: true }).click();
    const definition = main.getByRole("textbox", { name: "Edit definition", exact: true });
    await expect(definition).toHaveValue(candidates[0].definition);
    await definition.fill(revisedDefinition);
    await definition.blur();

    const close = main.getByRole("button", { name: "Close card", exact: true });
    if (width === 390) await close.click();
    const drafts = main.getByRole("button", { name: "Drafts (2)", exact: true });
    await expect(drafts).toBeVisible();
    if (await drafts.getAttribute("aria-expanded") !== "true") await drafts.click();
    const row = (word: string) => main.getByRole("button", { pressed: false }).filter({
      has: page.getByText(word, { exact: true }),
    });
    await expect(row("brug")).toHaveCount(0);
    await row("plein").click();
    await expect(main.getByText(candidates[2].definition, { exact: true })).toBeVisible();
    await expect(main.getByText(candidates[2].example, { exact: true })).toBeVisible();
    if (width === 390) await close.click();
    await row("fietser").click();
    await expect(main.getByText(revisedDefinition, { exact: true })).toBeVisible();
    await expect(save).toBeEnabled();
    expect(importedWords).toEqual([]);
    if (importSource) {
      await main.getByRole("button", { name: "Edit word", exact: true }).click();
      const headword = main.getByRole("textbox", { name: "Edit word", exact: true });
      await headword.fill(revisedHeadword);
      await headword.blur();
      await save.click();
      await expect.poll(() => importedWords).toEqual([revisedHeadword]);
      await expect(main.getByText(labelText, { exact: true })).toBeVisible();
      const openCollection = main.getByRole("button", { name: `Open collection · ${collectionName}`, exact: true });
      await openCollection.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("saved-in-collection.png") });
      if (width === 390 && source === "SRT subtitles") {
        await close.click();
        const remaining = row("plein");
        await expect(remaining).toBeFocused();
        await remaining.click();
        await expect(main.getByText(candidates[2].definition, { exact: true })).toBeVisible();
        expect(importedWords).toEqual([revisedHeadword]);
      } else {
        await openCollection.click();
        await expect.poll(() => collectionReads).toContain(collectionId);
      }

      // Reusing the same selection skips the saved word and keeps its sibling editable.
      const trigger = page.locator('[data-tour="global-assistant"]:visible').last();
      await trigger.click();
      await open.click();
      await expect(main.getByText(candidates[2].definition, { exact: true })).toBeVisible();
      await expect(save).toBeVisible();

      // Selecting only the saved candidate opens its existing entry by ID.
      await trigger.click();
      await chat.getByRole("checkbox", { name: "plein", exact: true }).uncheck();
      const before = requests.projectionLookups.length;
      await open.click();
      await expect.poll(() => requests.projectionLookups.slice(before).map(request => request.entryId)).toContain(savedId);
      await expect(save).not.toBeVisible();
      expect(importedWords).toEqual([revisedHeadword]);
    }
    expect(questions).toEqual(source === "an article link" ? [unavailableQuestion, question] : [question]);
    expect(cardWrites).toEqual([]);
  });
}
