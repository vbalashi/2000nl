import { expect, test } from "@playwright/test";
import { financeEntry, furnitureEntry, multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const ids = ["68100000-0000-4000-8000-000000000001", "68100000-0000-4000-8000-000000000002"];
const direction = "word-to-definition";

for (const width of [390, 1240]) {
  test(`Exclusion from chat requires confirmation for the selected library meaning at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height:900});
    const group = structuredClone(multiSenseBankGroup);
    const entries = [furnitureEntry, financeEntry].map((template, index) => {
      const entry = structuredClone(template);
      entry.entryId = ids[index];
      entry.card = structuredClone(financeEntry.card);
      if (entry.translation) entry.translation.entryId = entry.entryId;
      entry.capabilities = structuredClone(financeEntry.capabilities);
      for (const capability of entry.capabilities) capability.target.entryId = entry.entryId;
      return entry;
    });
    group.entries = entries;
    const hits = entries.map(entry => ({entryId:entry.entryId, word:"bank", definition:entry.contentNodes[0].text,
      dictionaryId:group.dictionary.dictionaryId, dictionary:group.dictionary.displayName}));
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile:"answer", useUuidSessionId:true,
      settingsOverrides:{preferences:{onboardingCompleted:true, onboardingLanguage:"en"}},
    });
    await page.route(/\/api\/(platform\/v2\/lookup|library\/(search|articles))$/, route => route.fulfill({ json:{
      contractVersion:"platform-lookup-v2", query:"bank",
      request:{contentLanguageCode:"nl", translationTargetLanguageCode:null, cardTypeId:direction, intent:"dictionary-lookup"},
      groups:[group], page:{selectedTierComplete:true, nextGroupCursor:null},
      librarySearch:{totalGroups:1, totalMeanings:2, matchingEntryIds:ids},
    }}));
    await page.route("**/api/library/category-search", route => route.fulfill({ json:{groups:[{
      id:route.request().postDataJSON().group, total:2, wordGroupCount:1,
      items:hits.map(hit => ({resultKey:hit.entryId, headwordGroupId:group.headwordGroupId,
        entry:{id:hit.entryId, headword:hit.word, languageCode:"nl"}})),
      page:{hasMore:false, nextCursor:null},
    }]}}));
    const actions: {actionId:string; target:{entryId:string; cardTypeId:string}}[] = [];
    await page.route("**/api/platform/v2/actions/library", route => {
      const body = route.request().postDataJSON();
      actions.push(body);
      const entry = entries.find(candidate => candidate.entryId === body.target.entryId);
      if (!entry?.card || body.actionId !== "mark-known" || body.target.cardTypeId !== entry.card.cardTypeId) {
        return route.fulfill({status:409, json:{error:"state_conflict"}});
      }
      entry.card.knownMark = {markId:"mark-bank", revision:"1", markedAt:"2026-01-01T10:00:00Z"};
      entry.card.stateRevision = "marked-" + entry.entryId;
      entry.capabilities = entry.capabilities.filter(capability => capability.actionId !== "mark-known");
      return route.fulfill({json:{contractVersion:"platform-action-v2", actionId:body.actionId,
        clientEventId:body.clientEventId, accepted:true, card:entry.card}});
    });
    const requestedTargets: string[] = [];
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({json:{userId, allowed:true}});
      const body = route.request().postDataJSON();
      if (body.question === "Find bank") return route.fulfill({json:{mode:"provider", message:"Found two meanings", sources:hits, suggestions:[]}});
      expect(body.screenContext).toMatchObject({cardTypeId:direction, canOpenExclusion:true});
      requestedTargets.push(body.screenContext.entryId);
      return route.fulfill({json:{mode:"provider", message:"Review the selected meaning.", appAction:"exclude_meaning", suggestions:[]}});
    });
    await page.getByRole("button", {name:"Statistics",exact:true}).click();
    const launcher = page.locator('[data-tour="global-assistant"]:visible').last();
    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox", {name:"Message to the assistant"});
    const review = panel.getByRole("button", {name:"Review exclusion", exact:true});
    const confirm = page.getByRole("dialog", {name:"Mark as known", exact:true});
    async function ask(question: string) {
      await composer.fill(question);
      await expect(panel.getByRole("button", {name:"Send",exact:true})).toBeEnabled();
      await composer.press("Enter");
    }
    async function selectMeaning(index: number) {
      await panel.getByRole("button", {name:"bank",exact:true}).nth(index).click();
      if (width <= 700) {
        await expect(page.getByTestId("library-sense-card-group")).toBeVisible();
        await launcher.click();
      }
      await expect(panel.getByRole("status").filter({hasText:hits[index].definition})).toBeVisible();
    }
    await launcher.click();
    await ask("Find bank");
    await selectMeaning(0);
    await ask("Where can I exclude this meaning from review?");
    await expect(review).toBeVisible();
    await selectMeaning(1);
    await expect(review).toHaveCount(0);
    await expect(confirm).toHaveCount(0);

    await ask("Exclude this meaning from review");
    await review.click();
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(hits[1].definition);
    await expect(confirm).not.toContainText(hits[0].definition);
    await expect(confirm).toContainText("Word → Meaning");
    await confirm.getByRole("button", {name:"Cancel",exact:true}).click();
    await expect(confirm).toHaveCount(0);
    expect(actions).toHaveLength(0);

    await launcher.click();
    await review.click();
    await confirm.getByRole("button", {name:"Mark as known",exact:true}).click();
    await expect.poll(() => actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      actionId:"mark-known", target:{entryId:ids[1], cardTypeId:direction},
    });
    expect(entries[0].card?.knownMark).toBeNull();
    await launcher.click();
    await expect(review).toHaveCount(0);
    expect(requestedTargets).toEqual(ids);
  });
}
