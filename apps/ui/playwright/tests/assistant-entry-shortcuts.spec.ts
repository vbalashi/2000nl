import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const query = "een ongewoon zitmeubel";
const headword = "bank";
const meanings = ["een zitmeubel", "een financiële instelling"];

for (const width of [390, 1240]) {
  test(`Library shortcuts open one assistant with the search or selected draft meaning at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const questions: { word: string; definition: string; selectedOrdinal: number; question: string;
      searchCategory?: string; searchScope?: string; history: { text: string }[] }[] = [];
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      questions.push(route.request().postDataJSON());
      return route.fulfill({ json: { mode: "provider", message: `Answer ${questions.length}`, suggestions: [] } });
    });
    await page.route("**/api/library/category-search", route => route.fulfill({ json: { groups: [{
      id: route.request().postDataJSON().group, total: 0, wordGroupCount: 0, items: [], page: { hasMore: false, nextCursor: null },
    }] } }));
    await page.route("**/api/library/search", route => {
      const request = route.request().postDataJSON();
      return route.fulfill({ json: { contractVersion: "platform-lookup-v2", query: request.query, request, groups: [],
        page: { selectedTierComplete: true, nextGroupCursor: null },
        librarySearch: { totalGroups: 0, totalMeanings: 0, matchingEntryIds: [] } } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });

    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    const close = panel.getByRole("button", { name: "Close assistant", exact: true });
    const library = page.getByRole("button", { name: "Library", exact: true });
    await library.click();
    const search = page.getByRole("textbox", { name: "Search words", exact: true });
    await search.fill(query);
    const recovery = page.getByRole("button", { name: "Help find the meaning", exact: true });
    await recovery.click();
    await expect(panel.getByText("Answer 1", { exact: true })).toBeVisible();
    expect(questions[0]).toMatchObject({ word: query, searchCategory: "headwords", searchScope: "All dictionaries" });
    await expect(page.getByRole("textbox", { name: "Message to the assistant" })).toHaveCount(1);
    await close.click();
    await expect(panel).toBeHidden();
    await expect(recovery).toBeFocused();

    await page.getByRole("button", { name: "Dutch · All dictionaries", exact: true }).click();
    await page.getByRole("menuitem", { name: "AI Agent Chat", exact: true }).click();
    await expect(panel.getByText("Answer 1", { exact: true })).toBeVisible();
    await composer.fill("What else fits this description?");
    await composer.press("Enter");
    await expect(panel.getByText("Answer 2", { exact: true })).toBeVisible();
    expect(questions[1]).toMatchObject({ word: query, searchCategory: "headwords", searchScope: "All dictionaries" });
    expect(questions[1].history.map(turn => turn.text)).toContain("Answer 1");
    await close.click();
    await search.fill("");
    await page.getByRole("button", { name: "Add your own word", exact: true }).click();
    expect(questions).toHaveLength(2);
    await page.getByRole("button", { name: "Edit word", exact: true }).click();
    const word = page.getByRole("textbox", { name: "Edit word", exact: true });
    await word.fill(headword);
    await word.press("Enter");
    await page.getByRole("button", { name: "Edit definition", exact: true }).click();
    const edit = page.getByRole("textbox", { name: "Edit definition", exact: true });
    await edit.fill(meanings[0]);
    await edit.blur();
    await page.getByRole("button", { name: "Add another meaning", exact: true }).click();
    await edit.fill(meanings[1]);
    await edit.blur();

    const asks = page.getByRole("button", { name: "Ask AI", exact: true });
    await expect(asks).toHaveCount(2);
    async function askAboutMeaning(index: number) {
      await asks.nth(index).click();
      await expect(composer).toBeInViewport();
      await expect(composer).toHaveValue("");
      await expect(page.getByRole("textbox", { name: "Message to the assistant" })).toHaveCount(1);
      const question = `Explain meaning ${index + 1}`;
      await composer.fill(question);
      await composer.press("Enter");
      await expect.poll(() => questions.at(-1)?.question).toBe(question);
      expect(questions.at(-1)).toMatchObject({ word: headword, selectedOrdinal: index + 1, definition: meanings[index] });
      await expect(panel.getByText(`Answer ${questions.length}`, { exact: true })).toBeVisible();
      return question;
    }

    const secondQuestion = await askAboutMeaning(1);
    const unsent = "Continue with this meaning";
    await composer.fill(unsent);
    await page.screenshot({ animations: "disabled", path: testInfo.outputPath("selected-meaning.png") });
    await close.click();
    await expect(panel).toBeHidden();
    await expect(asks.nth(1)).toBeFocused();
    await page.locator('[data-tour="global-assistant"]:visible').last().click();
    await expect(panel.getByText(secondQuestion, { exact: true })).toBeVisible();
    await expect(composer).toHaveValue(unsent);

    await panel.getByRole("button", { name: "General chat", exact: true }).click();
    await expect(composer).toHaveValue("");
    await composer.fill("Which training can I start?");
    await composer.press("Enter");
    await expect(panel.getByText("Answer 4", { exact: true })).toBeVisible();
    expect(questions[3]).toMatchObject({ question: "Which training can I start?", intent: "global-request" });
    await close.click();
    await asks.nth(1).click();
    await expect(composer).toHaveValue(unsent);
    await expect(panel.getByText(secondQuestion, { exact: true })).toBeVisible();
    await close.click();

    await askAboutMeaning(0);
    await expect(panel.getByText(secondQuestion, { exact: true })).toHaveCount(0);
    await close.click();
    await expect(panel).toBeHidden();
    await expect(asks.first()).toBeFocused();
    expect(questions).toHaveLength(5);
  });
}
