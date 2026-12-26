import { expect, test, type Page } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, installSupabaseSession } from "../utils/supabaseTestSession";
const learner = { id: "learning-language-welcome-user", email: "welcome@2000nl.test" };
const offered = ["nl", "en", "de", "it"].map(code => ({ code, paused: code !== "nl" }));
async function setup(page: Page, useSystemDefault = false) {
  await setupAuthenticatedTrainingAttributionPage(page, 0, { deferNavigation: true, userId: learner.id,
    visualProfile: "answer", settingsOverrides: { preferences: useSystemDefault ? { onboardingLanguage: undefined, onboardingCompleted: false } : { onboardingLanguage: "en", onboardingCompleted: false } } });
  await installSupabaseSession(page, buildFakeSupabaseSession(learner));
  await page.route("**/rest/v1/rpc/read_learner_configuration_v1", route => route.fulfill({ json: {
    trainingQuestionReminder: false, learningLanguageChoices: offered,
  }}));
}
for (const viewport of [{width:390,height:844}, {width:320,height:568}]) {
  test(`single-language setup works at ${viewport.width}px`, async ({page}) => {
    await page.setViewportSize(viewport); await setup(page);
    let attempts = 0;
    await page.route("**/rest/v1/rpc/complete_initial_language_setup_v1", route => {
      expect(route.request().postDataJSON()).toEqual({p_language:"it",p_added:false,p_translation:"en",p_start_tour:false});
      if (++attempts === 1) return route.fulfill({status:503,json:{message:"Unavailable"}});
      return route.fulfill({json:"saved"});
    });
    await page.goto("/");
    const welcome = page.getByRole("dialog", {name:"Choose your interface language"});
    await expect(welcome).toBeVisible({timeout:15000});
    if (viewport.width === 390) await page.screenshot({path:"test-results/first-run-interface.png"});
    await welcome.getByRole("button", {name:"Next"}).click();
    const learning = page.getByRole("dialog", {name:"Which language do you want to learn?"}).first();
    await expect(learning.getByRole("button", {name:"Dutch"})).toBeVisible();
    if (viewport.width === 390) await page.screenshot({path:"test-results/first-run-learning.png"});
    await learning.getByRole("button", {name:"Dutch"}).click();
    const picker = page.getByRole("dialog", {name:"Which language do you want to learn?"}).last();
    const search = picker.getByRole("textbox", {name:"Search languages"});
    await search.fill("Japanese");
    await expect(picker.getByText("No matching languages.")).toBeVisible();
    await search.fill("Italian");
    await picker.getByRole("button", {name:/^Italian(?: Italiano)? it$/i}).click();
    await expect(learning.getByRole("button", {name:"Italian"})).toBeVisible();
    await learning.getByRole("button", {name:"Next"}).click();
    const translation = page.getByRole("dialog", {name:"Choose your translation language"});
    await expect(translation).toBeVisible();
    if (viewport.width === 390) await page.screenshot({path:"test-results/first-run-translation.png"});
    await translation.getByRole("button", {name:"Next"}).click();
    const offer = page.getByRole("dialog", {name:"Would you like help getting started?"});
    await expect(offer).toBeVisible();
    expect(await offer.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
    await offer.screenshot({path:`test-results/first-run-offer-${viewport.width}.png`});
    await offer.getByRole("button", {name:"I’ll explore on my own"}).click();
    await expect(offer.getByRole("alert")).toBeVisible();
    await offer.getByRole("button", {name:"I’ll explore on my own"}).click();
    await expect(offer).toHaveCount(0);
  });
}

test("setup uses an available dictionary when there are no starter offers", async ({page}) => {
  await setup(page);
  await page.route("**/rest/v1/rpc/read_learner_configuration_v1", route => route.fulfill({json: {
    trainingQuestionReminder: false,
    learningLanguageChoices: [],
  }}));
  await page.route("**/rest/v1/rpc/get_available_learning_languages", route => route.fulfill({json: [{
    code: "fr", label: "Français", dictionary_count: 1, curated_list_count: 0, user_list_count: 0,
    has_training_eligible_lists: false,
  }]}));
  let saved: unknown;
  await page.route("**/rest/v1/rpc/complete_initial_language_setup_v1", route => {
    saved = route.request().postDataJSON();
    return route.fulfill({json: "saved"});
  });
  await page.goto("/");
  await page.getByRole("dialog", {name: "Choose your interface language"}).getByRole("button", {name: "Next"}).click();
  const learning = page.getByRole("dialog", {name: "Which language do you want to learn?"});
  await expect(learning.getByRole("button", {name: "French"})).toBeVisible();
  await learning.getByRole("button", {name: "Next"}).click();
  await page.getByRole("dialog", {name: "Choose your translation language"}).getByRole("button", {name: "Next"}).click();
  const offer = page.getByRole("dialog", {name: "Would you like help getting started?"});
  await offer.getByRole("button", {name: "I’ll explore on my own"}).click();
  await expect.poll(() => saved).toEqual({p_language: "fr", p_added: true, p_translation: "en", p_start_tour: false});
});

test("setup with an empty language catalog waits for a valid option after retry", async ({page}) => {
  await setup(page);
  let retried = false;
  await page.route("**/rest/v1/rpc/read_learner_configuration_v1", route => route.fulfill({json: {
    trainingQuestionReminder: false,
    learningLanguageChoices: retried ? [{code: "de", paused: false}] : [],
  }}));
  await page.route("**/rest/v1/rpc/get_available_learning_languages", route => route.fulfill({json: []}));
  await page.goto("/");
  await page.getByRole("dialog", {name: "Choose your interface language"}).getByRole("button", {name: "Next"}).click();
  const learning = page.getByRole("dialog", {name: "Which language do you want to learn?"});
  const next = learning.getByRole("button", {name: "Next"});
  await expect(learning.getByRole("status")).toHaveText("No starter training is currently available.");
  await expect(next).toBeDisabled();
  await expect(learning.locator('button[aria-haspopup]')).toHaveCount(0);
  retried = true;
  await learning.getByRole("button", {name: "Retry"}).click();
  await expect(learning.getByRole("button", {name: "German"})).toBeVisible();
  await expect(next).toBeEnabled();
});

test("accepting the guide saves the choice and starts after the language steps", async ({page}) => {
  await setup(page);
  await page.route("**/rest/v1/rpc/complete_initial_language_setup_v1", route => {
    expect(route.request().postDataJSON()).toEqual({p_language:"nl",p_added:false,p_translation:"en",p_start_tour:true});
    return route.fulfill({json:"saved"});
  });
  await page.goto("/");
  await page.getByRole("dialog", {name:"Choose your interface language"}).getByRole("button", {name:"Next"}).click();
  await page.getByRole("dialog", {name:"Which language do you want to learn?"}).getByRole("button", {name:"Next"}).click();
  await page.getByRole("dialog", {name:"Choose your translation language"}).getByRole("button", {name:"Next"}).click();
  await page.getByRole("dialog", {name:"Would you like help getting started?"}).getByRole("button", {name:"Yes, show me"}).click();
  await expect(page.getByRole("dialog", {name:"Would you like help getting started?"})).toHaveCount(0);
  const expected = {topic:'core',step:2};
  await expect.poll(async () => page.evaluate(() => {const value=JSON.parse(localStorage.getItem('2000nl:onboarding:v1:learning-language-welcome-user') ?? 'null'); return value && {topic:value.topic,step:value.step};})).toEqual(expected);
});

test('language steps stay aligned in day and night layouts', async ({page}) => {
 const fills = new Map<string,string>();
 for (const width of [412,819]) for (const dark of [false,true]) {
  await page.setViewportSize({width,height:850});
  await page.emulateMedia({colorScheme: dark ? 'dark' : 'light'});
  await setup(page);
  await page.addInitScript(mode => { document.documentElement.classList.toggle('dark',mode); },dark);
  await page.goto('/');
  const coords=[];
  for (const name of ['Choose your interface language','Which language do you want to learn?','Choose your translation language']) {
   const dialog=page.getByRole('dialog',{name}).first();
   await expect(dialog).toBeVisible();
   const title=await dialog.getByRole('heading').boundingBox();
   const picker=await dialog.locator('button[aria-haspopup]').first().boundingBox();
   const next=await dialog.getByRole('button',{name:'Next',exact:true}).boundingBox();
   coords.push([Math.round(title!.y),Math.round(picker!.y)]);
   fills.set(`${width}-${dark}`,await dialog.locator('button[aria-haspopup]').first().evaluate(el=>getComputedStyle(el).backgroundColor));
   expect(next!.height).toBe(44);
   expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
   await dialog.getByRole('button',{name:'Next',exact:true}).click();
  }
  expect(coords[1]).toEqual(coords[0]); expect(coords[2]).toEqual(coords[0]);
 }
 for (const width of [412,819]) expect(fills.get(`${width}-false`)).not.toBe(fills.get(`${width}-true`));
});

test('new learner defaults interface and translation to the supported system language', async ({page}) => {
 await page.addInitScript(() => Object.defineProperty(navigator,'language',{configurable:true,get:()=> 'ru-RU'}));
 await setup(page,true);
 let saved: unknown;
 await page.route('**/rest/v1/rpc/complete_initial_language_setup_v1',route=>{saved=route.request().postDataJSON();return route.fulfill({json:'saved'});});
 await page.goto('/');
 const first=page.getByRole('dialog',{name:'Выберите язык интерфейса'});
 await expect(first).toBeVisible(); await expect(first.getByRole('button',{name:'Русский'})).toBeVisible();
 await first.getByRole('button',{name:'Далее'}).click();
 const learning=page.getByRole('dialog',{name:'Какой язык вы хотите изучать?'});
 await expect(learning.getByRole('button',{name:'Нидерландский'})).toBeVisible();
 await learning.getByRole('button',{name:'Далее'}).click();
 const translation=page.getByRole('dialog',{name:'Выберите язык перевода'});
 await expect(translation.getByRole('button',{name:'Русский'})).toBeVisible();
 await translation.getByRole('button',{name:'Далее'}).click();
 await page.getByRole('dialog',{name:'Помочь вам начать?'}).getByRole('button',{name:'Разберусь самостоятельно'}).click();
 await expect.poll(()=>saved).toEqual({p_language:'nl',p_added:false,p_translation:'ru',p_start_tour:false});
});


test('a previously chosen interface language is not overwritten when signup resumes', async ({page}) => {
 await page.addInitScript(() => Object.defineProperty(navigator,'language',{configurable:true,get:()=> 'ru-RU'}));
 await setup(page);
 await page.goto('/');
 const first=page.getByRole('dialog',{name:'Choose your interface language'});
 await expect(first).toBeVisible();
 await expect(first.getByRole('button',{name:'English'})).toBeVisible();
});
