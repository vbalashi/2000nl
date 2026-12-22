import {expect,test,type Page} from '@playwright/test';
import {setupAuthenticatedTrainingAttributionPage} from '../support/trainingAttributionHarness';
import {currentAvailabilityStudyDay} from '../../lib/training/availability/model';
import {buildFakeSupabaseSession,installSupabaseSession} from '../utils/supabaseTestSession';

// Install the saved setup and count routes before the first navigation. A
// provisional visit can issue its own availability request during reload.
async function prepareAvailability(page:Page){
 const user={id:'training-attribution-user',email:'test@2000nl.test'};
 await setupAuthenticatedTrainingAttributionPage(page,0,{userId:user.id,deferNavigation:true,visualProfile:'answer',settingsOverrides:{preferences:{onboardingLanguage:'en'}}});
 await installSupabaseSession(page,buildFakeSupabaseSession(user));
}

for(const profile of [{name:'desktop-light',width:1280,height:900,dark:false},{name:'mobile-dark',width:390,height:844,dark:true}])test(`availability pending failure retry ${profile.name}`,async({page},info)=>{
 await page.setViewportSize({width:profile.width,height:profile.height});
 await page.emulateMedia({colorScheme:profile.dark?'dark':'light'});
 await prepareAvailability(page);
 const draft={family:'meaning',scenarioId:'understanding',modes:['word-to-definition'],cardFilter:'both',listValue:'curated:list-attribution',materialMode:'collection',newReviewRatio:2,dateWindow:'all',sourceValue:'all',sessionSize:5,vocabulary:{mode:'frequency',profile:'spoken',from:1,to:100,meanings:'all',materialKinds:[]}};
 await page.route('**/api/training/setups',route=>route.fulfill({json:{revision:1,document:{schemaVersion:1,mainTrainingId:'saved-70',trainings:[{id:'saved-70',name:'Frequency test',languageCode:'nl',draft}]}}}));
 let limitedCalls=0;let fail!:()=>void;const pending=new Promise<void>(resolve=>{fail=resolve;});
 await page.route('**/api/training/availability',async route=>{
  if(route.request().postDataJSON().draft.vocabulary?.meanings!=='all'){
   limitedCalls++;
   if(limitedCalls===1){await pending;await route.fulfill({status:503,json:{error:'training_availability_unavailable'}});return;}
  }
  await route.fulfill({json:{dueToday:1,totalReviews:4,newCards:6,studyDay:currentAvailabilityStudyDay('Europe/Amsterdam'),timezone:'Europe/Amsterdam',asOf:new Date().toISOString()}});
 });
 await page.goto('/');
 await page.getByRole('button',{name:'Edit Frequency test',exact:true}).first().click();
 await page.getByRole('button',{name:/^Filters/}).click();
 await page.getByRole('button',{name:'First meaning',exact:true}).click();
 const strip=page.getByRole('region',{name:'Available for training'});
 await expect(strip.getByRole('status')).toHaveAccessibleName('Updating card counts…');
 await strip.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('pending.png'),fullPage:true});
 fail();await expect(strip.getByRole('alert')).toContainText('Could not update the card counts.');
 expect(limitedCalls).toBe(1);
 await page.screenshot({path:info.outputPath('failed.png'),fullPage:true});
 await strip.getByRole('button',{name:'Try again'}).click();
 await expect(strip.getByRole('alert')).toHaveCount(0);await expect(strip.getByRole('status')).toHaveCount(0);
 await expect.poll(()=>limitedCalls).toBe(2);
});
for(const sample of [
 {name:'before the 04:00 study-day boundary',now:'2026-11-16T02:00:00.000Z',studyDay:'2026-11-15'},
 {name:'after the 04:00 study-day boundary',now:'2026-11-16T04:00:00.000Z',studyDay:'2026-11-16'},
])test(`renaming a saved training reuses counts for its unchanged normalized recipe ${sample.name}`,async({page})=>{
 await page.clock.setFixedTime(new Date(sample.now));
 await prepareAvailability(page);
 const draft={family:'meaning',scenarioId:'understanding',modes:['word-to-definition'],cardFilter:'both',listValue:'curated:list-attribution',materialMode:'collection',newReviewRatio:2,dateWindow:'all',sourceValue:'all',sessionSize:5};
 let snapshot={revision:1,document:{schemaVersion:1,mainTrainingId:'saved-70',trainings:[{id:'saved-70',name:'Frequency test',languageCode:'nl',draft}]}};
 await page.route('**/api/training/setups',async route=>{if(route.request().method()==='PUT'){snapshot={revision:snapshot.revision+1,document:route.request().postDataJSON().document};}await route.fulfill({json:snapshot});});
 let calls=0;
 await page.route('**/api/training/availability',async route=>{calls++;await route.fulfill({json:{dueToday:1,totalReviews:4,newCards:6,studyDay:sample.studyDay,timezone:'Europe/Amsterdam',asOf:sample.now}});});
 await page.goto('/');
 const main=page.getByRole('region',{name:'Main training'});
 // The cover reports session size. The editor below reports the source counts.
 const sessionSize=main.getByText('5 cards',{exact:true});
 await expect(sessionSize).toBeVisible();
 expect(calls).toBe(1);
 await main.getByRole('button',{name:'Edit Frequency test',exact:true}).click();
 const strip=page.getByRole('region',{name:'Available for training'});
 await expect(strip).toBeVisible();
 await expect(strip.locator('strong')).toHaveText(['4','1']);
 await expect(strip.getByRole('status')).toHaveCount(0);
 expect(calls).toBe(1);
 await page.getByRole('button',{name:'Training name',exact:true}).click();
 await page.getByRole('textbox',{name:'Training name'}).fill('Renamed frequency');
 await page.getByRole('button',{name:'Save changes',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Renamed frequency',exact:true})).toBeVisible();
 await expect(strip.locator('strong')).toHaveText(['4','1']);
 await expect(strip.getByRole('status')).toHaveCount(0);
 expect(calls).toBe(1);
 await page.getByRole('button',{name:'Back to Training',exact:true}).click();
 await expect(main.getByRole('heading',{name:'Renamed frequency',exact:true})).toBeVisible();
 await expect(sessionSize).toBeVisible();
 expect(calls).toBe(1);
});
