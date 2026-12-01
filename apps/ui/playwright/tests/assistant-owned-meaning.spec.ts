import { expect, test } from "@playwright/test";
import { financeEntry, furnitureEntry, multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const ids = ["68100000-0000-4000-8000-000000000001", "68100000-0000-4000-8000-000000000002"];
const example = "Ik haal geld bij de bank.";

for (const width of [390, 1240]) for (const owned of [true, false]) {
  test(`Global chat ${owned ? "edits the selected personal meaning" : "offers a private note on another author's meaning"} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const entries = [furnitureEntry, financeEntry].map((entry, index) => ({
      ...entry, entryId: ids[index], authorActions: { canEditPersonal: owned, canArchive: owned },
      translation: entry.translation && { ...entry.translation, entryId: ids[index] },
    }));
    const group = { ...multiSenseBankGroup, entries, dictionary: { ...multiSenseBankGroup.dictionary, isOwnPersonal: owned } };
    const hits = entries.map(entry => ({ entryId: entry.entryId, word: "bank", definition: entry.contentNodes[0].text,
      dictionaryId: group.dictionary.dictionaryId, dictionary: group.dictionary.displayName }));
    const explanation = owned ? "This is the financial institution." :
      "This meaning refers to a financial institution where people can deposit money or take out loans. ".repeat(18).trim();
    const reads: string[] = [];
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.route(/\/api\/(platform\/v2\/lookup|library\/(search|articles))$/, route => route.fulfill({ json: {
      contractVersion: "platform-lookup-v2", query: "bank",
      request: { contentLanguageCode: "nl", translationTargetLanguageCode: null, cardTypeId: "word-to-definition", intent: "dictionary-lookup" },
      groups: [group], page: { selectedTierComplete: true, nextGroupCursor: null },
      librarySearch: { totalGroups: 1, totalMeanings: 2, matchingEntryIds: ids },
    } }));
    await page.route("**/api/library/category-search", route => route.fulfill({ json: { groups: [{
      id: route.request().postDataJSON().group, total: 2, wordGroupCount: 1,
      items: hits.map(hit => ({ resultKey: hit.entryId, headwordGroupId: group.headwordGroupId, entry: { id: hit.entryId, headword: "bank", languageCode: "nl" } })),
      page: { hasMore: false, nextCursor: null },
    }] } }));
    await page.route("**/rpc/read_personal_article_editor_v1", route => {
      reads.push(route.request().postDataJSON().p_anchor);
      return route.fulfill({ json: { revision: "a".repeat(64), entries: hits.map((hit, index) => ({
        id: hit.entryId, headword: "bank", part_of_speech: "zn", gender: "de",
        raw: { definition: hit.definition, personalFields: index === 1 ? [{kind:"example", text:example}] : [] },
      })) } });
    });
    let savedNote: string | null = null;
    await page.route("**/api/library/entries/*/note", route => {
      if (route.request().method() === "PUT") savedNote = route.request().postDataJSON().notes;
      return route.fulfill({ json:{entryId:ids[1],revision:savedNote ? "1":"0",notes:savedNote} });
    });
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({json:{userId, allowed:true}});
      const body = route.request().postDataJSON();
      if (body.question === "Find bank") return route.fulfill({json:{mode:"provider", message:"Found", sources:hits, suggestions:[]}});
      if (body.question === "Explain this meaning") {
        expect(body.screenContext).toMatchObject({ entryId: ids[1], ordinal: 2, editable: owned });
        return route.fulfill({json:{mode:"provider", message:explanation, offerNote:true, suggestions:[]}});
      }
      expect(body).toMatchObject({question:"Explain this example", editingDraft:true, definition:hits[1].definition,
        article:{senses:[{definition:hits[1].definition, fields:[{kind:"example",text:example}]}]}});
      return route.fulfill({json:{mode:"provider",message:"The example is about withdrawing money.",suggestions:[]}});
    });
    await page.getByRole("button", {name:"Statistics",exact:true}).click();
    const trigger = page.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox", { name:"Message to the assistant" });
    async function ask(question: string) {
      await composer.fill(question);
      await expect(panel.getByRole("button", {name:"Send",exact:true})).toBeEnabled();
      await composer.press("Enter");
    }
    await trigger.click();
    await ask("Find bank");
    await panel.getByRole("button", {name:"bank",exact:true}).nth(1).click();
    if (width <= 700) {
      await expect(page.getByTestId("library-sense-card-group")).toBeVisible();
      await trigger.click();
    }
    await expect(panel.getByText(`bank · Meaning 2 · ${hits[1].definition}`, {exact:true})).toBeVisible();
    await ask("Explain this meaning");
    await expect(panel.getByText(explanation, {exact:true})).toBeVisible();
    const edit = panel.getByRole("button", {name:"Edit card · bank"});
    if (!owned) {
      await expect(edit).toHaveCount(0);
      await expect(panel.getByRole("button", {name:"Add reply to my note"})).toBeVisible();
      await panel.getByRole("button",{name:"Add reply to my note"}).click();
      const note = panel.getByRole("region",{name:"My note"});
      await expect(note.getByRole("textbox")).toHaveValue(explanation);
      const save = note.getByRole("button",{name:"Save",exact:true});
      await expect(save).toBeInViewport({ratio:0.98});
      await expect(note.getByRole("button",{name:"Cancel",exact:true})).toBeInViewport({ratio:0.98});
      await save.click();
      await expect.poll(() => savedNote).toBe(explanation);
      expect(reads).toEqual([]);
      return;
    }
    await edit.click();
    await expect.poll(() => reads).toEqual([ids[1]]);
    await expect(page.getByText(example, {exact:true})).toBeVisible();
    await trigger.click();
    await ask("Explain this example");
    await expect(panel.getByText("The example is about withdrawing money.", {exact:true})).toBeVisible();
  });
}
