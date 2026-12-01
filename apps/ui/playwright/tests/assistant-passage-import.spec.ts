import { expect, test } from "@playwright/test";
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
const cases = [390, 1240].flatMap(width => [
  { width, source: "a passage", question: `Pick words for my cards from this passage: ${passage}` },
  { width, source: "an article link", question: "Pick words from this article: https://example.test/cycling-in-town" },
]);
const revisedDefinition = "Iemand die zich met de fiets verplaatst.";

for (const { width, source, question } of cases) {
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
        passageDrafts: candidates,
      } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    const cardWrites: string[] = [];
    await page.route("**/rpc/save_personal_article_v2", route => {
      cardWrites.push(route.request().url());
      return route.abort();
    });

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
    await expect(open).toBeEnabled();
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
    expect(questions).toEqual(source === "an article link" ? [unavailableQuestion, question] : [question]);
    expect(cardWrites).toEqual([]);
  });
}
