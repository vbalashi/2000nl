import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { installTestMicrophone } from "../support/testMicrophone";

test.beforeEach(async ({ page }) => { await installTestMicrophone(page); });

test("An ambiguous card request can be clarified, then completed with an automatic article and a suggested example", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1260, height: 920 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
  const requests: string[] = [];
  await page.route("**/api/library/card-assistant", route => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
    const { intent, question } = request.postDataJSON();
    requests.push(intent ?? question);
    if (requests.length === 1) return route.fulfill({ json: {
      mode: "provider", message: "Bedoel je een zitmeubel of een financiële instelling?",
      needsClarification: true, suggestions: [],
    } });
    if (intent === "example") return route.fulfill({ json: {
      mode: "provider", message: "Een voorbeeld over de woonkamer.",
      suggestions: [{ kind: "example", text: "Ze zitten samen op de bank." }],
    } });
    return route.fulfill({ json: {
      mode: "provider", message: "Hier gaat het om een zitmeubel.",
      suggestions: [
        { kind: "definition", text: "een lang zitmeubel voor meerdere personen" },
        { kind: "partOfSpeech", text: "zn" },
        { kind: "nounArticle", text: "de" },
      ],
    } });
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    userId, visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Add your own word", exact: true }).click();
  await page.getByRole("button", { name: "Edit word", exact: true }).click();
  const word = page.getByRole("textbox", { name: "Edit word", exact: true });
  await word.fill("bank");
  await word.press("Enter");
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const assistant = page.getByRole("complementary", { name: "Ask AI" });
  const composer = assistant.getByRole("textbox", { name: "Message to the assistant" });
  await composer.fill("Maak een kaart voor bank.");
  await composer.press("Enter");
  await expect(assistant.getByText("Bedoel je een zitmeubel of een financiële instelling?")).toBeVisible();
  await expect(assistant.getByRole("button", { name: "Suggest a card for the meaning we discussed" })).toHaveCount(0);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("assistant-clarify.png") });

  await composer.fill("Ik bedoel het zitmeubel in de woonkamer.");
  await composer.press("Enter");
  await assistant.getByRole("button", { name: "Apply all", exact: true }).click();
  const example = assistant.getByRole("button", { name: "Suggest an example" });
  await expect(example).toBeVisible();
  await expect(page.getByRole("button", { name: "Article", exact: true })).toHaveText("de");
  await composer.fill("Ik wil zelf een voorbeeld geven.");
  await expect(example).toHaveCount(0);
  await composer.clear();
  await expect(example).toBeVisible();
  await assistant.getByRole("button", { name: "Dictate", exact: true }).click();
  await expect(assistant.getByRole("button", { name: "Stop dictation", exact: true })).toBeEnabled();
  await expect(example).toHaveCount(0);
  await assistant.getByRole("button", { name: "Cancel dictation", exact: true }).click();
  await expect(example).toBeVisible();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("assistant-next-actions.png") });

  await example.click();
  await assistant.getByRole("button", { name: "Use", exact: true }).click();
  await expect(example).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Article", exact: true })).toHaveText("de");
  await expect(page.getByRole("button", { name: "Save meaning", exact: true })).toBeEnabled();
  expect(requests).toEqual(["Maak een kaart voor bank.", "Ik bedoel het zitmeubel in de woonkamer.", "example"]);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("assistant-complete.png") });
});

test("Library search can open a complete personal draft when the dictionary hit is unsuitable", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1260, height: 920 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
  await page.route("**/api/library/search", route => {
    const request = route.request().postDataJSON();
    return route.fulfill({ json: {
      contractVersion: "platform-lookup-v2", query: request.query, request, groups: [],
      page: { selectedTierComplete: true, nextGroupCursor: null },
      librarySearch: { totalGroups: 0, totalMeanings: 0, matchingEntryIds: [] },
    } });
  });
  await page.route("**/api/library/category-search", route => {
    const { group } = route.request().postDataJSON();
    return route.fulfill({ json: { groups: [{
      id: group, total: 0, wordGroupCount: 0, items: [], page: { hasMore: false, nextCursor: null },
    }] } });
  });
  await page.route("**/api/library/card-assistant", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
    return route.fulfill({ json: {
      mode: "provider", message: "Een keukenlepel is hier te algemeen. Hiervoor past soeplepel.",
      sources: [], cardDraft: true, suggestions: [
        { kind: "headword", text: "soeplepel" },
        { kind: "definition", text: "een grote lepel om soep op te scheppen" },
        { kind: "example", text: "Schep de soep met een soeplepel in de kommen." },
        { kind: "partOfSpeech", text: "zn" }, { kind: "nounArticle", text: "de" },
      ],
    } });
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    userId, visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("textbox", { name: "Search words", exact: true }).fill("een lepel om soep op te scheppen");
  await page.getByRole("button", { name: "Help find the meaning", exact: true }).click();
  await page.getByRole("button", { name: /Go to draft/ }).click();
  const assistant = page.getByRole("complementary", { name: "Ask AI" });
  await expect(assistant.getByRole("button", { name: "Apply all", exact: true })).toBeInViewport();
  await assistant.screenshot({ animations: "disabled", path: testInfo.outputPath("assistant-first-draft.png") });
  await assistant.getByRole("button", { name: "Apply all", exact: true }).click();
  await expect(page.getByRole("button", { name: "Article", exact: true })).toHaveText("de");
  await expect(page.getByRole("button", { name: "Save meaning", exact: true })).toBeEnabled();
});
