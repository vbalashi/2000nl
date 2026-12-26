import {expect,test,type Locator} from '@playwright/test';
import {tourCopy,tourFlows} from '../../lib/onboarding/model';
import {setupAuthenticatedTrainingAttributionPage} from '../support/trainingAttributionHarness';
import {buildFakeSupabaseSession,installSupabaseSession} from '../utils/supabaseTestSession';

async function expectTourActionAccessible(guide:Locator,action:Locator){
 await expect.poll(async()=>{
  const g=await guide.evaluate(el=>{
   const r=el.getBoundingClientRect();let top=r.top,bottom=r.bottom,left=r.left,right=r.right;
   for(let parent=el.parentElement;parent;parent=parent.parentElement){const s=getComputedStyle(parent),p=parent.getBoundingClientRect();if(/auto|scroll|hidden|clip/.test(s.overflowY)){top=Math.max(top,p.top);bottom=Math.min(bottom,p.bottom);}if(/auto|scroll|hidden|clip/.test(s.overflowX)){left=Math.max(left,p.left);right=Math.min(right,p.right);}}
   return {x:left,y:top,width:Math.max(0,right-left),height:Math.max(0,bottom-top)};
  }),a=await action.boundingBox();
  return Boolean(g&&a&&(g.y+g.height<=a.y||g.y>=a.y+a.height||g.x+g.width<=a.x||g.x>=a.x+a.width));
 }).toBe(true);
 await action.click({trial:true,timeout:5000});
}

test('first-use guide starts with languages, pauses, and restores the current topic',async({page})=>{
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:false,onboardingLanguage:'en'}}});
 await expect(page.getByRole('heading',{name:'Choose your interface language'})).toBeVisible();
 await page.getByRole('button',{name:'Continue',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Choose your translation language'})).toBeVisible();
 await page.getByRole('button',{name:'Pause tour',exact:true}).click();
 await expect(page.getByRole('button',{name:'Resume introduction',exact:true})).toBeVisible();
 await page.reload();
 await page.getByRole('button',{name:'Resume introduction',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Choose your interface language'})).toBeVisible();
});

test('existing learner keeps the ordinary overview and can start onboarding from Settings',async({page})=>{
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{preferences:{onboardingLanguage:'en'}}});
 await expect(page.locator('[data-onboarding="launch"]')).toBeVisible();
 await expect(page.getByRole('heading',{name:'Choose your interface language'})).toHaveCount(0);
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Choose your interface language'})).toBeVisible();
});

test.describe("Start again responsive layout", () => {
  test.use({bypassCSP: true});

  for (const viewport of [{width: 350, height: 840}, {width: 1440, height: 900}]) {
    test(`Start again keeps language steps aligned at ${viewport.width}px`, async ({page}) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({reducedMotion: "reduce"});
      await setupAuthenticatedTrainingAttributionPage(page, 0, {
        devTestLogin: false,
        visualProfile: "answer",
        settingsOverrides: {preferences: {onboardingCompleted: true, onboardingLanguage: "en"}},
      });
      await page.locator('[data-tour="settings-button"]').click();
      if (viewport.width === 350) await page.getByRole("button", {name: "Getting started", exact: true}).click();
      await page.getByRole("button", {name: "Start again", exact: true}).click();
      const wizard = page.locator("dialog[data-training-hotkeys-suspended]");
      const next = wizard.getByRole("button", {name: "Next", exact: true});
      const panelColor = await wizard.evaluate(element => getComputedStyle(element).backgroundColor);
      const nextPositions: number[] = [];
      const selectorPositions: number[] = [];
      const selectorColors: string[] = [];
      const searchPositions: number[] = [];
      const selector = wizard.locator("button[aria-haspopup]");
      for (let step = 0; step < 3; step++) {
        await expect(next).toBeVisible();
        nextPositions.push(await next.evaluate(element => element.getBoundingClientRect().top));
        selectorPositions.push(await selector.evaluate(element => element.getBoundingClientRect().top));
        await next.hover();
        selectorColors.push(await selector.evaluate(element => getComputedStyle(element).backgroundColor));

        if (step === 0) {
          await wizard.getByRole("button", {name: "English", exact: true}).click();
          const menu = page.getByRole("menu");
          expect(await menu.evaluate(element => getComputedStyle(element).backgroundColor)).toBe(panelColor);
          const selected = menu.getByRole("menuitemradio", {name: "English", exact: true});
          const alternative = menu.getByRole("menuitemradio", {name: "Nederlands", exact: true});
          await expect(selected).toHaveAttribute("aria-checked", "true");
          await expect(selected.locator("svg")).toBeVisible();
          await expect(alternative.locator("svg")).toBeHidden();
          const labelStart = (element: HTMLElement) => element.querySelector("span")?.getBoundingClientRect().left;
          expect(await selected.evaluate(labelStart)).toBe(await alternative.evaluate(labelStart));
          await page.keyboard.press("Escape");
        }
        if (step === 2) await expect(wizard.getByText(/AI translations.*OpenAI.*mistakes/i)).toBeVisible();
        if (step > 0) {
          await selector.click();
          const picker = wizard.getByRole("dialog");
          const search = picker.getByRole("textbox", {name: "Search languages"});
          await expect(search).toBeVisible();
          searchPositions.push(await search.evaluate(element => element.getBoundingClientRect().top));
          if (viewport.width === 1440) {
            const field = (await selector.boundingBox())!;
            const dropdown = (await picker.boundingBox())!;
            expect(dropdown.y - field.y - field.height).toBeCloseTo(6, 0);
            expect(dropdown.x).toBeCloseTo(field.x, 0);
            expect(dropdown.width).toBeCloseTo(field.width, 0);
          }
          expect(await picker.evaluate(element => getComputedStyle(element).backgroundColor)).toBe(panelColor);
          await expect(picker.getByText(/ISO 639/i)).toHaveCount(0);
          const count = await picker.locator(":scope > p").textContent();
          const eligible = Number(count?.match(/\d+/)?.[0]);
          expect(eligible).toBeGreaterThan(0);
          expect(eligible).toBeLessThan(step === 1 ? 10 : 60);
          const current = picker.locator('button[aria-current="true"]');
          await expect(current.locator("svg")).toBeVisible();
          await current.click();
          await expect(picker).toHaveCount(0);
        }
        if (step < 2) await next.click();
      }
      for (const [label, positions] of Object.entries({nextPositions, selectorPositions, searchPositions})) {
        expect(Math.max(...positions) - Math.min(...positions), `${label}: ${positions.join(", ")}`).toBeLessThan(2);
      }
      expect(new Set(selectorColors).size, selectorColors.join(", ")).toBe(1);
      expect(selectorColors[0]).not.toBe(panelColor);

      await wizard.getByRole("button", {name: "Back", exact: true}).click();
      await wizard.getByRole("button", {name: "Back", exact: true}).click();
      const header = wizard.locator("header");
      await page.addStyleTag({content: `dialog[data-training-hotkeys-suspended] header p {
        font-size: 44px !important;
        line-height: 1.3 !important;
        transition: none !important;
      }`});
      const enlarged = await header.locator("p").evaluate(element => {
        const style = getComputedStyle(element);
        return {
          fontSize: parseFloat(style.fontSize),
          lineHeight: parseFloat(style.lineHeight),
          height: element.getBoundingClientRect().height,
        };
      });
      expect(enlarged.fontSize).toBeGreaterThanOrEqual(40);
      expect(enlarged.height).toBeGreaterThan(enlarged.lineHeight + 1);
      const measured = await header.evaluate(element => ({
        actual: element.clientHeight,
        content: element.scrollHeight,
        overflow: getComputedStyle(element).overflowY,
      }));
      expect(measured.overflow).toBe("visible");
      expect(measured.content, JSON.stringify(measured)).toBeLessThanOrEqual(measured.actual + 1);
    });
  }
});

test("the guide pauses at a missing training source and opens learning languages", async ({ page }) => {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false,
    deferNavigation: true,
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: false, onboardingLanguage: "en" } },
  });
  await page.route("**/api/training/setups", route => route.fulfill({
    json: { revision: 1, document: { schemaVersion: 1, mainTrainingId: "starter", trainings: [{
      id: "starter", name: "Dilum 100", languageCode: "nl",
      draft: {
        family: "meaning", scenarioId: "understanding", modes: ["word-to-definition"],
        cardFilter: "both", materialMode: "collection", listValue: "curated:removed-list",
        newReviewRatio: 2, dateWindow: "all", sourceValue: "all", sessionSize: 10,
      },
    }] } },
  }));
  await installSupabaseSession(page, buildFakeSupabaseSession({
    id: "training-attribution-user", email: "test@2000nl.test",
  }));
  await page.goto("/");

  const guide = page.locator('[data-training-hotkeys-suspended="true"]');
  await expect(guide).toContainText("1 / 10");
  await guide.getByRole("button", { name: "Continue", exact: true }).click();
  await guide.getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator('[data-onboarding="nav-training"]:visible').click();

  const blocked = page.locator('[data-onboarding="launch-unavailable"]');
  await expect(blocked).toContainText("Selected material is unavailable");
  await expect(guide).toHaveCount(0);
  await expect(blocked.getByRole("button", { name: "Library", exact: true })).toBeEnabled();
  await blocked.getByRole("button", { name: "Learning languages" }).click();
  await expect(page.getByRole("heading", { name: "Learning languages" })).toBeVisible();
});

test("returning from Settings switches away from a paused learning language", async ({ page }) => {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    deferNavigation: true, visualProfile: "answer",
    settingsOverrides: { language_code: "it", preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
  });
  let document = {
    schemaVersion: 1, disabledDictionaryIds: [],
    learningLanguages: [{ code: "it", paused: false }, { code: "nl", paused: true }],
  };
  await page.route("**/api/settings/material", route => {
    if (route.request().method() === "PUT") document = route.request().postDataJSON().document;
    return route.fulfill({ json: { revision: 1, document } });
  });
  await page.route("**/rest/v1/rpc/get_learning_preferences", route => route.fulfill({
    json: { language_code: "it", training_mode: "word-to-definition", modes_enabled: ["word-to-definition"],
      card_filter: "both", new_review_ratio: 2, active_scenario: "understanding" },
  }));
  await installSupabaseSession(page, buildFakeSupabaseSession({
    id: "training-attribution-user", email: "test@2000nl.test",
  }));
  await page.goto("/");

  await expect(page.getByRole("region", { name: "Main training" })).toContainText("Italian");
  await page.locator('[data-tour="settings-button"]').click();
  await page.getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Languages", exact: true }).click();
  const dutch = page.getByRole("switch", { name: "Study Dutch" });
  const italian = page.getByRole("switch", { name: "Study Italian" });
  await dutch.click();
  await expect(dutch).toHaveAttribute("aria-checked", "true");
  await italian.click();
  await expect(italian).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "Training", exact: true }).click();

  await expect(page.getByRole("region", { name: "Main training" })).toContainText("Dutch");
  await expect(page.locator('[data-onboarding="launch"]')).toBeEnabled();
});

test("the Turkish invitations topic can be skipped without a code", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED !== "true", "Requires sharing-enabled browser phase");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("2000nl:onboarding:v1:training-attribution-user", JSON.stringify({
      version: 1, topic: "incoming", step: 0, status: "paused", coreCompleted: true,
      completedTopics: ["core"], remaining: ["languages"],
    }));
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false, visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "tr" } },
  });
  await page.locator('[data-tour="settings-button"]').click();
  await page.getByRole("button", { name: tourCopy.tr.tourName, exact: true }).click();
  await page.getByRole("button", { name: tourCopy.tr.resume, exact: true }).click();
  const guide = page.locator('[data-training-hotkeys-suspended="true"]');
  for (const [index, target] of [
    "nav-library", "library-shared", "shared-received", "invitation-add",
  ].entries()) {
    await expect(guide).toContainText(`${index + 1} / 8`);
    await page.locator(`[data-onboarding="${target}"]:visible`).click();
  }
  await expect(guide).toContainText("5 / 8");
  const input = page.locator('[data-onboarding="invitation-input"]');
  await expect(input.getByRole("textbox")).toHaveValue("");
  await expectTourActionAccessible(guide, input.getByRole("button", { name: "Daveti kontrol et" }));
  await guide.getByRole("button", { name: tourCopy.tr.skipInvitation }).click();
  await expect(guide).toContainText("1 / 3");
  await expect(input).toHaveCount(0);
  const checkpoint = await page.evaluate(() => JSON.parse(localStorage.getItem("2000nl:onboarding:v1:training-attribution-user")!));
  expect(checkpoint).toMatchObject({ topic: "languages", completedTopics: ["core"] });
});

test('guide stays within mobile safe areas and remains scrollable on a short viewport',async({page})=>{
 await page.setViewportSize({width:393,height:852});
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:false,onboardingLanguage:'en'}}});
 const tooltip=page.locator('[data-training-hotkeys-suspended="true"]');
 await expect(tooltip).toBeVisible();
 // Simulate device insets in browser engines that do not expose a physical notch.
 await page.addStyleTag({content:'[class*="safeArea"] { padding: 59px 0 34px !important; } [data-training-hotkeys-suspended="true"] { max-height: min(var(--tour-slot-height, 100vh), calc(100vh - 117px)) !important; }'});
 await page.setViewportSize({width:393,height:400});
 await expect.poll(async()=>{const r=await tooltip.boundingBox();return r&&r.y>=70&&r.y+r.height<=354;}).toBe(true);
 await tooltip.evaluate(el=>{const p=document.createElement('p');p.textContent='Extra content '.repeat(200);el.insertBefore(p,el.lastElementChild);});
 await expect.poll(()=>tooltip.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
 const button=tooltip.getByRole('button',{name:'Continue',exact:true});
 await button.scrollIntoViewIfNeeded();
 await button.click();
 await expect(page.getByRole('heading',{name:'Choose your translation language'})).toBeVisible();
});

test('mobile guide highlights a target inside a dialog and respects reduced motion',async({page})=>{
 await page.setViewportSize({width:393,height:852});
 await page.emulateMedia({reducedMotion:'reduce'});
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:false,onboardingLanguage:'en'}}});
 await expect(page.getByRole('heading',{name:'Choose your interface language'})).toBeVisible();
 await page.evaluate(()=>{
  const original=document.querySelector<HTMLElement>('[data-onboarding="interface"]')!;
  const host=original.closest('[data-account-palette]')!;
  original.removeAttribute('data-onboarding');
  const dialog=document.createElement('dialog');
  dialog.style.setProperty('--practice-focus',getComputedStyle(original).getPropertyValue('--practice-focus'));
  const target=document.createElement('button');
  target.dataset.onboarding='interface';target.textContent='Dialog target';
  dialog.append(target);host.append(dialog);dialog.showModal();
 });
 const target=page.getByRole('button',{name:'Dialog target'});
 await expect.poll(()=>target.evaluate(el=>Array.from(el.classList).some(name=>name.includes('target')))).toBe(true);
 await expect.poll(()=>target.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('solid');
 await expect.poll(()=>target.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
 const tooltip=page.locator('[data-training-hotkeys-suspended="true"]');
 await expect(tooltip).toBeVisible();
 const pause=tooltip.getByRole('button',{name:'Pause tour'});
 await expect(pause).toHaveCSS('border-top-width','0px');
 await pause.click();
 await expect.poll(()=>target.evaluate(el=>Array.from(el.classList).some(name=>name.includes('target')))).toBe(false);
});

for(const readingSize of ['normal','largest','extra'])test(`mobile launch guidance leaves the highlighted action tappable (${readingSize})`,async({page})=>{
 await page.setViewportSize({width:393,height:852});
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{reading_size_phone:readingSize,reading_size_desktop:readingSize,preferences:{onboardingCompleted:false,onboardingLanguage:'ru'}}});
 const tooltip=page.locator('[data-training-hotkeys-suspended="true"]');
 await expect(tooltip).toBeVisible();
 await tooltip.locator('button').last().click();
 await tooltip.locator('button').last().click();
 await page.locator('[data-onboarding="nav-training"]:visible').click();
 await expect(tooltip).toContainText('4 / 10');
 await page.addStyleTag({content:'[class*="safeArea"] { padding: 59px 0 34px !important; } [data-app-frame] { padding-top: 59px !important; }'});
 await page.setViewportSize({width:393,height:851});
 const launch=page.locator('[data-onboarding="launch"]');
 // Let the floating guide settle after its content, target and safe viewport change.
 await page.waitForTimeout(500);
 await expect.poll(async()=>{
  const action=await launch.boundingBox(),guide=await tooltip.boundingBox();
  return Boolean(action&&guide&&(guide.y+guide.height<=action.y||guide.y>=action.y+action.height||guide.x+guide.width<=action.x||guide.x>=action.x+action.width));
 }).toBe(true);
 await expect(tooltip).not.toContainText('Нажмите подсвеченную кнопку');
 await expect(tooltip).toContainText('Если карточек нет');
 if(readingSize==='normal')await expect.poll(()=>tooltip.evaluate(el=>el.scrollHeight<=el.clientHeight)).toBe(true);
 await tooltip.locator('p').last().scrollIntoViewIfNeeded();
 // A visible locator alone does not prove that an overlay lets the user tap it.
 await launch.click({trial:true,timeout:5000});
 await launch.click();
 await expect(tooltip).toContainText('5 / 10');
});

for(const device of [{width:393,height:852,size:'largest'},{width:320,height:568,size:'extra'}])test(`core walkthrough keeps every required control tappable ${device.width}`,async({page}, testInfo)=>{
 const showPremium = process.env.PLAYWRIGHT_COMMERCIAL_POLICY === "true" && device.width === 393;
 await page.route("**/api/billing/sandbox", route => showPremium ? route.fulfill({ json: {
   clientToken: "test_billing", prices: { month: "monthly", year: "yearly" }, checkoutReady: true, fulfillment: true,
 } }) : route.fulfill({ status: 404 }));
 await page.route("**/api/billing/sandbox/access", route => route.fulfill({ json: { access: { active: false } } }));
 await page.route("https://cdn.paddle.com/paddle/v2/paddle.js", route => route.fulfill({
   contentType: "application/javascript",
   body: `window.Paddle = { Environment: { set() {} }, Initialize() {}, async PricePreview({items}) {
     return { data: { details: { lineItems: items.map(({priceId}) => ({
       price: { id: priceId }, formattedTotals: { total: priceId === "monthly" ? "€6.00" : "€60.00" }
     })) } } };
   } };`,
 }));
 await page.setViewportSize(device);
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{reading_size_phone:device.size,reading_size_desktop:device.size,preferences:{onboardingCompleted:false,onboardingLanguage:'ru'}}});
 const guide=page.locator('[data-training-hotkeys-suspended="true"]');
 await expect(guide).toBeVisible();
 await page.addStyleTag({content:'[class*="safeArea"] { padding: 59px 0 34px !important; }'});
 for(let index=0;index<10;index++){
  await expect(guide).toContainText(`${index+1} / 10`);
  const continueButton=guide.locator('button').last();
  if(index===0)await expectTourActionAccessible(guide,page.locator('[data-onboarding="interface"]'));
  if(index===1)for(const control of await page.locator('[data-onboarding="translation"] button').all())await expectTourActionAccessible(guide,control);
  if([0,1,4,6,9].includes(index)){
   await continueButton.scrollIntoViewIfNeeded();
   await continueButton.click();
  }else{
   const selectors:Record<number,string>={2:'[data-onboarding="nav-training"]:visible',3:'[data-onboarding="launch"]',5:'[data-onboarding="reveal"]',7:'[data-onboarding="learn"], [data-testid="training-review-grid"] button',8:'[data-onboarding="session-close"]'};
   const action=page.locator(selectors[index]).first();
   await expect(action).toBeVisible();
   await page.waitForTimeout(300);
   await expectTourActionAccessible(guide,action);
   await action.click();
  }
 }
 if (showPremium) {
  const offer = page.getByRole("dialog");
  await expect(offer.getByText("vooruitgang", { exact: true })).toBeVisible();
  await expect(offer.getByText("€60.00", { exact: true })).toBeVisible();
  await expect(offer.getByRole("button", { name: "Закрыть", exact: true })).toHaveCount(0);
  const continueFree = offer.getByRole("button", { name: "Продолжить с Free", exact: true });
  await expect(continueFree).toBeInViewport({ ratio: 1 });
  const action = await continueFree.boundingBox();
  expect(action && action.y + action.height).toBeLessThanOrEqual(device.height - 20);
  await page.screenshot({ path: testInfo.outputPath("onboarding-premium.png"), style: "nextjs-portal { display: none }" });
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(continueFree).toBeInViewport({ ratio: 1 });
  const compactAction = await continueFree.boundingBox();
  expect(compactAction?.height).toBeGreaterThanOrEqual(44);
  expect(compactAction && compactAction.y + compactAction.height).toBeLessThanOrEqual(628);
  await continueFree.click({ trial: true });
  await page.screenshot({ path: testInfo.outputPath("onboarding-premium-compact.png"), style: "nextjs-portal { display: none }" });
  await continueFree.click();
  await expect(offer).toHaveCount(0);
  await expect(page.getByRole("button", { name: tourCopy.ru.cardTopic, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: tourCopy.ru.appearanceTopic, exact: true })).toBeVisible();
 }
 await expect(guide).toHaveCount(0);
});

for(const topic of ['languages','appearance','card'] as const)test(`live ${topic} tour required actions remain accessible`,async({page})=>{
 await page.setViewportSize({width:320,height:568});
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{reading_size_phone:'extra',reading_size_desktop:'extra',preferences:{onboardingCompleted:true,onboardingLanguage:'ru'}}});
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:tourCopy.ru.tourName,exact:true}).click();
 const labels={languages:'languagesTopic',appearance:'appearanceTopic',card:'cardTopic'} as const;
 await page.getByRole('button',{name:tourCopy.ru[labels[topic]],exact:true}).click();
 const guide=page.locator('[data-training-hotkeys-suspended="true"]');
 await expect(guide).toBeVisible();
 await page.addStyleTag({content:'nextjs-portal { display:none !important; } [class*="safeArea"] { padding: 59px 0 34px !important; }'});
 for(let index=0;index<tourFlows[topic].length;index++){
  const step=tourFlows[topic][index];
  const currentGuide=step.id==='report-close'?page.getByRole('note',{name:tourCopy.ru.tourName}):guide;
  if(step.bypass&&await page.locator(step.bypass).filter({visible:true}).count())continue;
  await expect(currentGuide).toContainText(`${index+1} / ${tourFlows[topic].length}`);
  if(step.next==='continue'){
   const button=currentGuide.locator('button').last();
   await button.scrollIntoViewIfNeeded();await button.click();
  }else{
   const target=page.locator(step.target).filter({visible:true}).first();
   const action=await target.evaluate(el=>el.matches('button,input,a')?'self':'child')==='self'?target:target.locator('button,input,a').filter({visible:true}).first();
   await page.waitForTimeout(300);
   await expectTourActionAccessible(currentGuide,action);await action.click();
  }
 }
});

test('Back pauses a collections tour in place before returning to settings and resuming',async({page})=>{
 await page.setViewportSize({width:1024,height:768});
 await setupAuthenticatedTrainingAttributionPage(page,0,{devTestLogin:false,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:tourCopy.en.tourName,exact:true}).first().click();
 await page.getByRole('button',{name:tourCopy.en.collectionsTopic,exact:true}).click();
 const guide=page.locator('[data-training-hotkeys-suspended="true"]');
 await expect(guide).toContainText('1 / 16');
 const targetUrl=page.url();
 await page.goBack();
 await expect(guide).toHaveCount(0);
 await expect(page).toHaveURL(targetUrl);
 await expect(page.getByRole('button',{name:'Create training',exact:true})).toBeVisible();
 await page.goBack();
 await expect(page.getByRole('button',{name:tourCopy.en.resume,exact:true})).toBeVisible();
 await expect(guide).toHaveCount(0);
 await page.getByRole('button',{name:tourCopy.en.resume,exact:true}).click();
 await expect(guide).toContainText('1 / 16');
 await expect(page.locator('[data-onboarding="nav-library"]:visible').first()).toBeVisible();
});

test('restart opens language setup, preserves other active languages and retries conflicts', async ({page}) => {
 await setupAuthenticatedTrainingAttributionPage(page,0,{deferNavigation:true,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
 const document={schemaVersion:1,disabledDictionaryIds:[],learningLanguages:[{code:'nl',paused:false},{code:'en',paused:false}]};
 await page.route('**/api/settings/material',route=>route.fulfill({json:{revision:1,document}}));
 let attempts=0;
 await page.route('**/rest/v1/rpc/restart_language_setup_v1',route=>{
  const body=route.request().postDataJSON();
  expect(body.p_language).toBe('nl');
  expect(body.p_document.learningLanguages).toEqual(document.learningLanguages);
  return route.fulfill({json:++attempts===1?'conflict':'saved'});
 });
 await installSupabaseSession(page,buildFakeSupabaseSession({id:'training-attribution-user',email:'test@2000nl.test'}));
 await page.goto('/');
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await page.getByRole('dialog',{name:'Choose your interface language'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Which language do you want to learn?'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Choose your translation language'}).getByRole('button',{name:'Next'}).click();
 const offer=page.getByRole('dialog',{name:'Would you like help getting started?'});
 await offer.getByRole('button',{name:'Yes, show me'}).click();
 await expect(offer.getByRole('alert')).toBeVisible();
 await offer.getByRole('button',{name:'Yes, show me'}).click();
 await expect(offer).toHaveCount(0);
 await expect.poll(()=>attempts).toBe(2);
});

test('cancelled restart leaves the interface language unchanged', async ({page}) => {
 await setupAuthenticatedTrainingAttributionPage(page,0,{deferNavigation:true,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
 let writes=0;
 await page.route('**/rest/v1/rpc/restart_language_setup_v1',route=>{writes++; return route.fulfill({json:'saved'});});
 await installSupabaseSession(page,buildFakeSupabaseSession({id:'training-attribution-user',email:'test@2000nl.test'}));
 await page.goto('/');
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 const first=page.getByRole('dialog',{name:'Choose your interface language'});
 await first.getByRole('button',{name:'English'}).click();
 await page.getByRole('menuitemradio',{name:'Русский'}).click();
 const changed=page.getByRole('dialog',{name:'Выберите язык интерфейса'});
 await expect(changed).toBeVisible();
 await changed.getByRole('button',{name:'Закрыть'}).click();
 await expect(changed).toHaveCount(0);
 expect(writes).toBe(0);
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Choose your interface language'})).toBeVisible();
});

test("Start again previews a right-to-left locale in the wizard and its picker", async ({page}) => {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    deferNavigation: true,
    visualProfile: "answer",
    settingsOverrides: {preferences: {onboardingCompleted: true, onboardingLanguage: "en"}},
  });
  await installSupabaseSession(page, buildFakeSupabaseSession({id: "training-attribution-user", email: "test@2000nl.test"}));
  await page.goto("/");
  await page.locator('[data-tour="settings-button"]').click();
  await page.getByRole("button", {name: "Start again", exact: true}).click();
  await page.getByRole("dialog", {name: "Choose your interface language"})
    .getByRole("button", {name: "English"}).click();
  await page.getByRole("menuitemradio", {name: "العربية"}).click();

  const wizard = page.getByRole("dialog", {name: "اختر لغة الواجهة"});
  await expect(wizard).toHaveCSS("direction", "rtl");
  await expect(page.locator("html")).toHaveCSS("direction", "ltr");
  await wizard.getByRole("button", {name: "التالي", exact: true}).click();

  const learningStep = page.getByRole("dialog", {name: "ما اللغة التي تريد تعلمها؟"});
  await learningStep.getByRole("button", {name: /الهولندية/}).click();
  const search = page.getByRole("textbox", {name: "البحث عن اللغات"});
  const picker = search.locator("xpath=ancestor::dialog[1]");
  await expect(search).toBeVisible();
  await expect(picker).toHaveCSS("direction", "rtl");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await learningStep.getByRole("button", {name: "إغلاق", exact: true}).click();
  await expect(learningStep).toHaveCount(0);
  await expect(page.getByRole("button", {name: "Start again", exact: true})).toBeVisible();
});

async function enableDutchAndEnglishLearning(page: import("@playwright/test").Page) {
  await page.route("**/rpc/get_available_learning_languages", route => route.fulfill({
    json: [{code: "nl", label: "Nederlands"}, {code: "en", label: "English"}].map(language => ({
      ...language, dictionary_count: 1, curated_list_count: 1, user_list_count: 0,
      has_training_eligible_lists: true,
    })),
  }));
}

test('restart preselects the learning language saved by the previous restart', async ({page}) => {
 await setupAuthenticatedTrainingAttributionPage(page,0,{deferNavigation:true,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
 const document={schemaVersion:1,disabledDictionaryIds:[],learningLanguages:[{code:'nl',paused:false},{code:'en',paused:false}]};
 await page.route('**/api/settings/material',route=>route.fulfill({json:{revision:1,document}}));
 await page.route('**/rest/v1/rpc/restart_language_setup_v1',route=>route.fulfill({json:'saved'}));
 await installSupabaseSession(page,buildFakeSupabaseSession({id:'training-attribution-user',email:'test@2000nl.test'}));
 await enableDutchAndEnglishLearning(page);
 await page.goto('/');
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await page.getByRole('dialog',{name:'Choose your interface language'}).getByRole('button',{name:'Next'}).click();
 const learning=page.getByRole('dialog',{name:'Which language do you want to learn?'}).first();
 await learning.getByRole('button',{name:'Dutch'}).click();
 const picker=page.getByRole('dialog',{name:'Which language do you want to learn?'}).last();
 await picker.getByRole('textbox',{name:'Search languages'}).fill('English');
 await picker.getByRole('button',{name:/^English(?: English)? en$/i}).click();
 await learning.getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Choose your translation language'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Would you like help getting started?'}).getByRole('button',{name:'I’ll explore on my own'}).click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await page.getByRole('dialog',{name:'Choose your interface language'}).getByRole('button',{name:'Next'}).click();
 await expect(page.getByRole('dialog',{name:'Which language do you want to learn?'}).getByRole('button',{name:'English'})).toBeVisible();
});

test('restart keeps the implicit language catalog when the selected language is already active', async ({page}) => {
 await setupAuthenticatedTrainingAttributionPage(page,0,{deferNavigation:true,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
 const document={schemaVersion:1,disabledDictionaryIds:[],learningLanguages:[]};
 await page.route('**/api/settings/material',route=>route.fulfill({json:{revision:1,document}}));
 let saved: unknown;
 await page.route('**/rest/v1/rpc/restart_language_setup_v1',route=>{saved=route.request().postDataJSON();return route.fulfill({json:'saved'});});
 await installSupabaseSession(page,buildFakeSupabaseSession({id:'training-attribution-user',email:'test@2000nl.test'}));
 await page.goto('/');
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await page.getByRole('dialog',{name:'Choose your interface language'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Which language do you want to learn?'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Choose your translation language'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Would you like help getting started?'}).getByRole('button',{name:'I’ll explore on my own'}).click();
 await expect.poll(()=>saved).toMatchObject({p_language:'nl',p_document:document});
});

for (const changeLanguage of [false, true]) test(`restart ${changeLanguage ? 'with a new language' : 'with the same language'} preserves an active training session`, async ({page}) => {
 await setupAuthenticatedTrainingAttributionPage(page,0,{deferNavigation:true,visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
 const document={schemaVersion:1,disabledDictionaryIds:[],learningLanguages:[{code:'nl',paused:false},{code:'en',paused:false}]};
 await page.route('**/api/settings/material',route=>route.fulfill({json:{revision:1,document}}));
 await page.route('**/rest/v1/rpc/restart_language_setup_v1',route=>route.fulfill({json:'saved'}));
 await installSupabaseSession(page,buildFakeSupabaseSession({id:'training-attribution-user',email:'test@2000nl.test'}));
 if (changeLanguage) await enableDutchAndEnglishLearning(page);
 await page.goto('/');
 await page.getByRole('button',{name:'Start training',exact:true}).click();
 await expect(page.getByTestId('training-sense-card-v2')).toBeVisible();
 const key='2000nl:training-session:training-attribution-user';
 const before=await page.evaluate(key=>localStorage.getItem(key),key);
 expect(before).toBeTruthy();
 await page.locator('[data-tour="settings-button"]').click();
 await page.getByRole('button',{name:'Start again',exact:true}).click();
 await page.getByRole('dialog',{name:'Choose your interface language'}).getByRole('button',{name:'Next'}).click();
 const learning=page.getByRole('dialog',{name:'Which language do you want to learn?'}).first();
 if (changeLanguage) {
  await learning.getByRole('button',{name:'Dutch'}).click();
  const picker=page.getByRole('dialog',{name:'Which language do you want to learn?'}).last();
  await picker.getByRole('textbox',{name:'Search languages'}).fill('English');
  await picker.getByRole('button',{name:/^English(?: English)? en$/i}).click();
 }
 await learning.getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Choose your translation language'}).getByRole('button',{name:'Next'}).click();
 await page.getByRole('dialog',{name:'Would you like help getting started?'}).getByRole('button',{name:'I’ll explore on my own'}).click();
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(before);
 await expect(async () => {
  await page.getByRole('button',{name:'Training',exact:true}).first().click();
  await expect(page.getByTestId('training-sense-card-v2')).toBeVisible({timeout:1500});
 }).toPass({timeout:15000});
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(before);
});
