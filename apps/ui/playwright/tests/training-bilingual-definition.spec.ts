import {expect, test} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {setupAuthenticatedTrainingAttributionPage} from '../support/trainingAttributionHarness';

test.use({actionTimeout:15000});
const source=['Een korte mondelinge of schriftelijke mededeling aan iemand.','Een gebouw om in te wonen.','Een overeenkomst om iemand op een bepaalde tijd te ontmoeten.','Iets wat kan gebeuren.','Het gevoel dat iemand eerlijk is.','Een vriendelijk verzoek om ergens te komen.','Het proces waarbij iets anders wordt.','Kennis die je krijgt doordat je iets meemaakt.','De plaats en de dingen die om iemand heen zijn.','De taak om voor iets te zorgen.','Iets wat je je van vroeger herinnert.','Voorwerpen die je gebruikt om werk te doen.','Een gelegenheid waarbij mensen elkaar zien.','Een verandering van plaats of houding.','Een officieel verzoek om iets te krijgen.','Een keuze na over verschillende mogelijkheden te hebben nagedacht.'];
const en=['A short spoken or written message to someone.','A building where people live.','An arrangement to meet someone at an agreed time.','A possibility.','Confidence that a person will act honestly and reliably, fulfil promises, communicate openly, and take responsibility for decisions even in difficult or uncertain circumstances, over a long period of time.','An invitation.','The process by which something becomes different.','Knowledge or skill gained through experience.','Surroundings.','A duty to take care of something.','Something that you remember from the past.','Tools used to make or repair things.','A meeting between people.','A change of position.','A formal request for something.','A choice made after thinking carefully about several different options.'];
const ru=['Короткое устное или письменное сообщение кому-либо.','Здание, в котором живут люди.','Договорённость о встрече в определённое время.','То, что может произойти.','Уверенность в том, что человек честен и выполнит обещания.','Просьба прийти куда-либо.','Процесс, в результате которого что-то становится другим.','Знания, полученные благодаря пережитым событиям.','Место и вещи вокруг человека.','Обязанность заботиться о чём-либо.','То, что человек помнит о прошлом.','Предметы, которые используют для работы.','Случай, когда люди видятся друг с другом.','Изменение места или положения.','Официальная просьба получить что-либо.','Выбор после обдумывания нескольких вариантов.'];
for(const width of [412,819]) for(const language of ['en','ru'] as const) test(`stable definition ${width} NL/${language}`,async({browser},testInfo)=>{
 test.setTimeout(180000);
 const context=await browser.newContext({viewport:{width,height:900},hasTouch:true,isMobile:width===412});const page=await context.newPage();
 const fixture=await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:'answer',sessionPlannedTotal:16,settingsOverrides:{training_grade_swipe_enabled:true,training_audio_swipe_enabled:true,translation_lang:language,preferences:{onboardingCompleted:true,onboardingLanguage:'en'}},transformLookupGroup:group=>({...group,entries:group.entries.map(entry=>{
  if(entry.kind!=='sense-card')return entry;const index=(Number(entry.entryId.match(/\d+$/)?.[0]??1)-1)%16;
  return {...entry,illustration:{src:'/card-scenes/' + 'a'.repeat(64) + '.webp',provider:'owned' as const,status:'accept' as const},contentNodes:entry.contentNodes.map(node=>node.kind!=='definition'?node:{...node,text:source[index],translations:node.translations.map(t=>({...t,targetLanguageCode:language,text:(language==='en'?en:ru)[index]}))})};
 })})});
 await page.route('**/card-scenes/**',route=>route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#e7e1f0"/><path d="M40 75h160v100H40z M40 75l80 60 80-60" fill="none" stroke="#71608d" stroke-width="5"/></svg>'}));
 await page.getByRole('button',{name:'Start training',exact:true}).click();
 const stage=page.getByTestId('training-sense-card-stage');const rows=[];
 for(let i=0;i<16;i++){
  await expect(stage.getByRole('button',{name:'Show answer'})).toBeVisible();await stage.getByRole('button',{name:'Show answer'}).click();
  const area=stage.getByTestId('bilingual-definition');await expect(area).toBeVisible();const scene=stage.locator('figure img');await expect(scene).toBeVisible();
  const nl=stage.getByRole('button',{name:/· nl$/i}),other=stage.getByRole('button',{name:new RegExp(`· ${language}$`,'i')});
  await nl.click();const before=await page.evaluate(()=>{const a=document.querySelector('[data-testid="bilingual-definition"]')!,img=document.querySelector('[data-testid="training-sense-card-stage"] figure img')!,card=document.querySelector('[data-testid="training-sense-card-shell"]')!;const p=[...a.querySelectorAll('p')];return {image:img.getBoundingClientRect().top,bottom:card.getBoundingClientRect().bottom,height:a.getBoundingClientRect().height,text:p.map(x=>({height:x.getBoundingClientRect().height,size:parseFloat(getComputedStyle(x).fontSize),line:parseFloat(getComputedStyle(x).lineHeight)}))}});
  await other.click();const after=await page.evaluate(()=>({image:document.querySelector('[data-testid="training-sense-card-stage"] figure img')!.getBoundingClientRect().top,bottom:document.querySelector('[data-testid="training-sense-card-shell"]')!.getBoundingClientRect().bottom}));
  expect(Math.abs(after.image-before.image)).toBeLessThan(.5);expect(Math.abs(after.bottom-before.bottom)).toBeLessThan(.5);expect(before.height+.5).toBeGreaterThanOrEqual(Math.max(...before.text.map(x=>x.height)));rows.push({before,after});
  if(i===0&&width===412){
   await expect(page.getByTestId('training-card-swipe-wrapper')).toHaveCSS('touch-action','pan-y pinch-zoom');
   await nl.click();const box=(await area.boundingBox())!;const session=await context.newCDPSession(page);const x=box.x+box.width*.7,y=box.y+Math.min(box.height/2,20);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let j=1;j<=6;j++)await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-j*20,y}]});await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await expect(other).toHaveAttribute('aria-pressed','true');expect(fixture.requests.progressActions).toHaveLength(0);
   await page.waitForTimeout(300);await page.screenshot({path:testInfo.outputPath(`definition-${language}-${width}.png`)});
   await page.emulateMedia({reducedMotion:'reduce'});
   expect(await stage.getByRole('group',{name:'Definition'}).locator('span[aria-hidden=true]').evaluate(e=>parseFloat(getComputedStyle(e).transitionDuration))).toBeLessThan(.001);
   await area.evaluate(e=>e.style.setProperty('--practice-definition-size','28px'));
   await expect.poll(()=>area.locator('[data-definition-version=source] p').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))).toBe(28);
   await area.evaluate(e=>e.style.removeProperty('--practice-definition-size'));
   await page.emulateMedia({reducedMotion:'no-preference'});
  }
  if(i===0&&width===819){await page.waitForTimeout(300);await page.screenshot({path:testInfo.outputPath(`definition-${language}-${width}.png`)});}
  if(i<15){const beforeWord=await stage.getByTestId('sense-card-headword-lockup').first().innerText();await stage.getByRole('button',{name:'Good',exact:true}).click();await expect(stage.getByTestId('sense-card-headword-lockup').first()).not.toHaveText(beforeWord);}
 }
 await writeFile(testInfo.outputPath(`measurements-${width}-${language}.json`),JSON.stringify(rows,null,2));await context.close();
});

test('vertical touch scrolls a long definition without changing language or grading',async({browser})=>{
 const context=await browser.newContext({viewport:{width:412,height:650},hasTouch:true,isMobile:true});const page=await context.newPage();
 const fixture=await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:'answer',settingsOverrides:{training_grade_swipe_enabled:true,training_audio_swipe_enabled:true,preferences:{onboardingCompleted:true,onboardingLanguage:'en'}},transformLookupGroup:group=>({...group,entries:group.entries.map(entry=>entry.kind!=='sense-card'?entry:{...entry,contentNodes:entry.contentNodes.map(node=>node.kind!=='definition'?node:{...node,text:'Een lange omschrijving met verschillende woorden en voorbeelden. '.repeat(24)})})})});
 await page.getByRole('button',{name:'Start training',exact:true}).click();const stage=page.getByTestId('training-sense-card-stage');await stage.getByRole('button',{name:'Show answer'}).click();const reading=stage.getByTestId('training-answer-scroll'),area=stage.getByTestId('bilingual-definition');await expect(area).toBeVisible();
 const before=await reading.evaluate(e=>e.scrollTop);const box=(await area.boundingBox())!,viewport=(await reading.boundingBox())!;const x=box.x+box.width/2,y=Math.max(viewport.y+60,Math.min(box.y+30,viewport.y+viewport.height-30));const cdp=await context.newCDPSession(page);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let j=1;j<=6;j++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-j*20}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await expect.poll(()=>reading.evaluate(e=>e.scrollTop)).toBeGreaterThan(before);expect(fixture.requests.progressActions).toHaveLength(0);await expect(stage.getByRole('button',{name:/· nl$/i})).toHaveAttribute('aria-pressed','true');await context.close();
});
