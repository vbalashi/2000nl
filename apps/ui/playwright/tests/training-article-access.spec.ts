import {expect, test} from '@playwright/test';
import {setupAuthenticatedTrainingAttributionPage} from '../support/trainingAttributionHarness';

for (const width of [412,819]) for (const scheme of ['light','dark'] as const) {
 test(`article action, focus and contrast at ${width}px ${scheme}`, async ({page,browserName}) => {
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
  await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:'answer',settingsOverrides:{theme_preference:'system',preferences:{onboardingCompleted:true,onboardingLanguage:'en'}}});
  await page.getByRole('button',{name:'Start training',exact:true}).click();
  const stage=page.getByTestId('training-sense-card-stage');
  await expect(stage.getByRole('button',{name:'Show answer'})).toBeEnabled();
  if (width === 412 && scheme === 'light') {
   await page.keyboard.press('Shift+i');
   const before=page.getByRole('dialog',{name:'Word details'});
   await expect(before).toBeVisible();
   await before.getByRole('button',{name:'Close',exact:true}).click();
   await expect(stage).toHaveAttribute('data-side','face');
  }
  await stage.getByRole('button',{name:'Show answer'}).click();
  const article=stage.getByRole('button',{name:'Full article'});
  await expect(article).toBeVisible();
  await expect(stage.getByRole('button',{name:'Word details'})).toHaveCount(0);
  await expect(article).toHaveAttribute('data-onboarding','details');
  await expect(article).toHaveAttribute('aria-keyshortcuts','Shift+I');
  const appearance=await article.evaluate(el=>{
   const style=getComputedStyle(el); const bg=getComputedStyle(el.closest('[data-testid="training-sense-card-shell"]')!).backgroundColor;
   const rgb=(value:string)=>value.match(/[\d.]+/g)!.slice(0,3).map(Number);
   const lum=(value:string)=>{const [r,g,b]=rgb(value).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
   const a=lum(style.color),b=lum(bg);
   const host=el.closest('[data-account-palette]')!;const previous=host.getAttribute('data-account-palette')!;
   const palettes=['violet','blue','indigo','graphite'].map(palette=>{host.setAttribute('data-account-palette',palette);const x=lum(getComputedStyle(el).color),y=lum(getComputedStyle(el.closest('[data-testid=training-sense-card-shell]')!).backgroundColor);return {palette,ratio:(Math.max(x,y)+.05)/(Math.min(x,y)+.05)}});
   host.setAttribute('data-account-palette',previous);return {ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),height:el.getBoundingClientRect().height, border:style.borderTopWidth,palettes};
  });
  expect(appearance.ratio).toBeGreaterThanOrEqual(4.5);
  for(const palette of appearance.palettes) expect(palette.ratio, palette.palette).toBeGreaterThanOrEqual(4.5);
  expect(appearance.height).toBeGreaterThanOrEqual(48);
  expect(appearance.border).toBe('0px');
  await stage.focus();
  for (let i=0;i<20 && !await article.evaluate(el=>el===document.activeElement);i++) await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(article).toBeFocused();
  await expect(article).toHaveCSS('outline-style','solid');
  await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Word details'}); await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await expect(article).toBeFocused(); await expect(stage).toHaveAttribute('data-side','answer');
  await page.keyboard.press('Shift+i'); await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await expect(stage).toHaveAttribute('data-side','answer');
 });
}

test('custom details shortcut still opens the current article',async({page})=>{
 await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en',trainingShortcuts:{details:['Shift+R',null]}}}});
 await page.getByRole('button',{name:'Start training',exact:true}).click();
 const stage=page.getByTestId('training-sense-card-stage');
 await stage.getByRole('button',{name:'Show answer'}).click();
 await expect(stage.getByRole('button',{name:'Full article'})).toHaveAttribute('aria-keyshortcuts','Shift+R');
 await page.keyboard.press('Shift+r');
 await expect(page.getByRole('dialog',{name:'Word details'})).toBeVisible();
});

test('meaning indicator names the visible article action on both sides',async({page})=>{
 await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:'answer',settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:'en'}},transformLookupGroup:group=>({...group,senseCount:2,entryCount:2,entries:group.entries.map(entry=>entry.kind==='sense-card'?{...entry,meaningOrdinal:1,meaningCount:2}:entry)})});
 await page.getByRole('button',{name:'Start training',exact:true}).click();
 const stage=page.getByTestId('training-sense-card-stage');
 const indicator=stage.locator('[data-meaning-indicator] button');
 await indicator.click();
 await expect(stage.locator('[data-meaning-indicator] [role=tooltip]')).toContainText('Full article');
 await indicator.click();
 await stage.getByRole('button',{name:'Show answer'}).click();
 await indicator.click();
 await expect(stage.locator('[data-meaning-indicator] [role=tooltip]')).toContainText('Full article');
 await expect(stage.getByRole('button',{name:'Full article'})).toBeVisible();
});
