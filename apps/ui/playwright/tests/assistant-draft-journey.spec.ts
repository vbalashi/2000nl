import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const collectionId = "68100000-0000-4000-8000-000000000001";
const savedId = "68100000-0000-4000-8000-000000000002";
const original = "De boot ligt bij een zandbank.";
const alternative = "Bij eb zie je de zandbank.";
const draft = {word:"zandbank", definition:"Een ondiepe plek in zee.", kind:"word", article:"de",
  partOfSpeech:"zn", fields:[{kind:"example",text:original}]};

for (const width of [390,1240]) {
  test(`Global chat adds an example to the active draft at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:"reduce"});
    await setupAuthenticatedTrainingAttributionPage(page,0,{
      userId, visualProfile:"answer", useUuidSessionId:true,
      settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:"ru"}},
    });
    const fromCollection = width === 390;
    let releaseSearch!: () => void;
    let searchStarted = 0;
    const searchGate = new Promise<void>(resolve => { releaseSearch = resolve; });
    if (fromCollection) await page.route("**/api/library/category-search", async route => {
      searchStarted++;
      await searchGate;
      await route.fulfill({status:403,json:{error:"dictionary_search_access_changed"}}).catch(() => {});
    });
    const collection = {id:collectionId,name:"Practice",ownership:"owned",itemCount:0};
    await page.route("**/api/library/card-assistant", async route => {
      if (route.request().method() === "GET") return route.fulfill({json:{userId,allowed:true}});
      const body = route.request().postDataJSON();
      const base = {mode:"provider",message:"Готово",suggestions:[]};
      if (body.question === "Добавь zandbank в Practice") return route.fulfill({json:{...base,mode:"collectionAddition",
        collectionAddition:{collections:[collection],selectedCollectionId:collectionId,rows:[{term:"zandbank",status:"missing",candidates:[]}]}}});
      if (body.question === "А если мне хочется другой пример?") {
        expect(body).toMatchObject({editingDraft:true,word:draft.word,definition:draft.definition,
          article:{senses:[{definition:draft.definition,fields:draft.fields}]}});
        return route.fulfill({json:{...base,message:"Вот другой пример: "+alternative,exampleDraft:alternative}});
      }
      return route.fulfill({json:{...base,editorDraft:draft}});
    });
    let saves = 0;
    await page.route("**/rpc/save_personal_article_v2", async route => {
      const body = route.request().postDataJSON();
      expect(body.p_senses[0]).toMatchObject({definition:draft.definition,fields:[...draft.fields,{kind:"example",text:alternative}]});
      saves++;
      return route.fulfill({json:{ids:[savedId],revision:"a".repeat(64)}});
    });
    const attempts: unknown[] = [];
    await page.route("**/api/library/card-assistant/collection/add", async route => {
      attempts.push(route.request().postDataJSON());
      if (attempts.length === 1) return route.abort("connectionreset");
      return route.fulfill({json:{collectionId,addedCount:1,existingCount:0}});
    });
    await page.getByRole("button",{name:"Библиотека",exact:true}).click();
    const trigger = page.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    await trigger.click();
    const input = panel.locator("textarea").last();
    async function ask(question:string) {
      await input.fill(question);
      await input.press("Enter");
    }
    const question = 'Можно ли добавить слово «песчаная отмель»?';
    await input.fill(question);
    const frame = input.locator("..");
    const before = await frame.boundingBox();
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new Error("recording unavailable"); };
      Object.defineProperty(navigator,"clipboard",{value:{writeText:(text:string)=>sessionStorage.setItem("copied",text)}});
    });
    await panel.getByRole("button",{name:"Диктовать",exact:true}).click();
    const dismiss = panel.getByRole("button",{name:"Закрыть уведомление",exact:true});
    await expect(dismiss).toBeVisible();
    expect(await frame.boundingBox()).toEqual(before);
    const notice = dismiss.locator("..");
    await expect(notice).toHaveCSS("border-top-width","0px");
    await expect(notice).toHaveCSS("box-shadow","none");
    const box = await notice.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(before!.y);
    await dismiss.click();
    await expect(input).toHaveValue(question);
    if (fromCollection) {
      await ask("Добавь zandbank в Practice");
      await expect(panel.getByText("Не найдено",{exact:true})).toBeVisible();
      await expect(panel.getByRole("radio")).toHaveCount(0);
    }
    await ask(question);
    const save = page.getByRole("button",{name:"Сохранить значение",exact:true});
    await expect(save).toBeVisible();
    await expect(page.getByText(original,{exact:true})).toBeVisible();
    if (fromCollection) {
      await expect.poll(() => searchStarted).toBeGreaterThan(0);
      releaseSearch();
      await expect(page.getByText("Эта коллекция или метка больше недоступна.")).toHaveCount(1);
      await expect(save).toBeVisible();
    }
    await trigger.click();
    await ask("А если мне хочется другой пример?");
    const card = panel.getByRole("region",{name:"Пример",exact:true});
    await expect(card.locator("blockquote")).toHaveText(alternative);
    await expect(panel.getByText(alternative,{exact:true})).toHaveCount(1);
    await expect(panel.getByText("Найдено в словарях",{exact:true})).toHaveCount(0);
    await card.getByRole("button",{name:/Пример · Копировать/}).click();
    expect(await page.evaluate(()=>sessionStorage.getItem("copied"))).toBe(alternative);
    const addExample = card.getByRole("button",{name:"Добавить в черновик"});
    await addExample.click();
    await expect(addExample).toBeDisabled();
    await trigger.click();
    expect(saves).toBe(0);
    await save.click();
    await expect.poll(()=>saves).toBe(1);
    expect(attempts).toHaveLength(0);
    const add = page.getByRole("button",{name:"Добавить в коллекцию",exact:true});
    if (fromCollection) {
      await add.click();
      await expect(add.locator("..").getByRole("alert")).toBeVisible();
      await add.click();
      await expect(page.getByRole("button",{name:"Открыть коллекцию · Practice"})).toBeVisible();
      expect(attempts).toHaveLength(2);
      expect(attempts[0]).toMatchObject({collectionId,entryIds:[savedId],operationId:expect.any(String)});
      expect(attempts[1]).toEqual(attempts[0]);
    } else {
      await expect(save).not.toBeVisible();
      await expect(add).not.toBeVisible();
    }
  });
}
