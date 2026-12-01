import { expect, test } from "@playwright/test";
import { furnitureEntry, multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const first = "Een lichte veer van een vogel.";
const second = "Een metalen onderdeel dat terugveert.";

for (const width of [390, 1240]) test(`A personal article retains two separately saved meanings at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:840});
  await setupAuthenticatedTrainingAttributionPage(page,0,{userId,visualProfile:"answer",useUuidSessionId:true,
    settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:"ru"}}});
  await page.route("**/api/library/card-assistant", async route => {
    if (route.request().method()==="GET") return route.fulfill({json:{userId,allowed:true}});
    return route.fulfill({json:{mode:"provider",message:"Готово",suggestions:[],editorDraft:{word:"veer",definition:first,kind:"word",article:"de",partOfSpeech:"zn",fields:[]}}});
  });
  const saves: Array<{p_senses: Array<{definition: string}>; p_anchor: string | null}> = [];
  let editorReads = 0;
  const ids = ["68100000-0000-4000-8000-000000000001", "68100000-0000-4000-8000-000000000002"];
  await page.route(/\/api\/(platform\/v2\/lookup|library\/(search|articles))$/, async route => {
    if (!saves.length) return route.fulfill({json:{contractVersion:"platform-lookup-v2",query:"",request:{contentLanguageCode:"nl",translationTargetLanguageCode:null,cardTypeId:"word-to-definition",intent:"dictionary-lookup"},groups:[],page:{selectedTierComplete:true,nextGroupCursor:null}}});
    const entries = saves.map((body, i) => ({...furnitureEntry,entryId:ids[i],authorActions:{canEditPersonal:true,canArchive:true},translation:null,
      contentNodes:[{...furnitureEntry.contentNodes[0],text:body.p_senses[0].definition}]}));
    const group = {...multiSenseBankGroup,headwordGroupId:"veer",header:{...multiSenseBankGroup.header,text:"veer"},entries,entryCount:entries.length,senseCount:entries.length};
    return route.fulfill({json:{contractVersion:"platform-lookup-v2",query:"veer",request:{contentLanguageCode:"nl",translationTargetLanguageCode:null,cardTypeId:"word-to-definition",intent:"dictionary-lookup"},groups:[group],page:{selectedTierComplete:true,nextGroupCursor:null}}});
  });
  await page.route("**/api/library/category-search", async route => route.fulfill({json:{groups:[{id:route.request().postDataJSON().group,total:saves.length ? 1 : 0,wordGroupCount:saves.length ? 1 : 0,items:saves.length ? [{resultKey:ids[0],headwordGroupId:"veer",entry:{id:ids[0],headword:"veer",languageCode:"nl"}}] : [],page:{hasMore:false,nextCursor:null}}]}}));
  await page.route("**/rpc/read_personal_article_editor_v1", async route => {
    editorReads++;
    return route.fulfill({json:{revision:"2".repeat(64),entries:saves.map((body,i)=>({id:ids[i],headword:"veer",part_of_speech:"zn",gender:"de",raw:{definition:body.p_senses[0].definition,personalFields:[]}}))}});
  });
  await page.route("**/rpc/save_personal_article_v2", async route => {
    const body = route.request().postDataJSON(); saves.push(body);
    return route.fulfill({json:{ids:[`68100000-0000-4000-8000-00000000000${saves.length}`],revision:String(saves.length).repeat(64)}});
  });
  await page.getByRole("button",{name:"Библиотека",exact:true}).click();
  const trigger=page.locator('[data-tour="global-assistant"]');
  await trigger.click();
  const panel=page.locator("#global-assistant-panel");
  await panel.locator("textarea").last().fill("Создай личную карточку для veer в значении птичье перо");
  await panel.locator("textarea").last().press("Enter");
  await expect(page.getByText(first,{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Добавить ещё значение"}).click();
  const input=page.getByRole("textbox",{name:"Править определение"});
  await input.fill(second);
  await input.blur();
  const save=page.getByRole("button",{name:"Сохранить значение",exact:true});
  await expect(save).toHaveCount(2);
  await save.first().click();
  await expect.poll(()=>saves.length).toBe(1);
  expect(saves[0].p_senses[0].definition).toBe(first);
  await page.getByRole("button",{name:"Сохранить значение",exact:true}).click();
  await expect.poll(()=>saves.length).toBe(2);
  expect(saves[1].p_senses[0].definition).toBe(second);
  expect(saves[1].p_anchor).toBe(ids[0]);
  await page.getByRole("button",{name:/ещё|действия|more/i}).first().click({timeout:5000});
  await page.getByRole("menuitem",{name:"Редактировать карточку"}).click();
  await expect(page.getByText(first,{exact:true})).toBeVisible();
  await expect(page.getByText(second,{exact:true})).toBeVisible();
  await expect.poll(() => editorReads).toBe(1);
});
