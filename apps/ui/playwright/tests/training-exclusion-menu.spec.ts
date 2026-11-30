import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { getUiMessages } from "../../lib/uiMessages";
import { platformV2Message } from "../../lib/platform/platformV2ClientI18n";

test("Known choice transfers reading focus on resize without stealing button focus", async ({page}) => {
  await page.setViewportSize({width:320,height:568});
  await page.emulateMedia({reducedMotion:"reduce"});
  await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:"answer",useUuidEntryIds:true,useUuidSessionId:true,settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:"en"}}});
  const copy=getUiMessages("en").trainingSession.knownChoice;
  await page.getByRole("button",{name:/^Start training$/i}).click();
  const stage=page.getByTestId("training-sense-card-stage");
  await stage.getByRole("button",{name:platformV2Message("en","senseCard.answer.show"),exact:true}).click();
  await stage.getByRole("button",{name:copy.markKnown,exact:true}).click();
  const choice=page.getByRole("region",{name:copy.choiceLabel,exact:true});
  const next=choice.getByRole("button",{name:copy.next,exact:true});
  await expect(next).toBeEnabled();
  await expect(choice.locator('[data-motion="mark"]')).toHaveCSS("animation-name","none");
  const reading=choice.getByTestId("training-answer-scroll");
  await expect(reading).toHaveAttribute("data-reading-layout","compact");
  await reading.focus();
  await expect(reading).toBeFocused();
  await page.setViewportSize({width:320,height:844});
  await expect(reading).toHaveAttribute("data-reading-layout","regular");
  await expect(reading).toBeFocused();
  await page.setViewportSize({width:320,height:568});
  await expect(reading).toHaveAttribute("data-reading-layout","compact");
  await expect(reading).toBeFocused();
  await next.focus();
  await page.setViewportSize({width:320,height:844});
  await expect(reading).toHaveAttribute("data-reading-layout","regular");
  await expect(next).toBeFocused();
  await page.setViewportSize({width:320,height:568});
  await expect(reading).toHaveAttribute("data-reading-layout","compact");
  await expect(next).toBeFocused();
});
for (const language of ["en", "nl", "ru"] as const) {
  test(`${language}: Known choices stay bounded and Back cancels on either card side`, async ({page}, testInfo) => {
    await page.setViewportSize({width:320, height:568});
    await page.emulateMedia({reducedMotion:"reduce"});
    const fixture = await setupAuthenticatedTrainingAttributionPage(page, 0, {visualProfile:"answer", useUuidEntryIds:true,
      useUuidSessionId:true, settingsOverrides:{reading_size_phone:"extra", reading_size_desktop:"extra",
        preferences:{onboardingCompleted:true, onboardingLanguage:language}}});
    const copy = getUiMessages(language).trainingSession.knownChoice;
    await page.getByRole("button", {name:/Training starten|Start training|Начать тренировку/i}).click();
    const stage = page.getByTestId("training-sense-card-stage");
    await expect(stage).toBeVisible();
    const opener = stage.getByRole("button", {name:copy.markKnown, exact:true});
    for (const side of ["face", "answer"] as const) {
      if (side === "answer") await stage.getByRole("button", {name:platformV2Message(language,"senseCard.answer.show"), exact:true}).click();
      await expect(stage).toHaveAttribute("data-side",side);
      await expect(stage).not.toHaveAttribute("data-reveal-moving","true");
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));});
      await opener.click();
      const choice = page.getByRole("region", {name:copy.choiceLabel, exact:true});
      await expect(choice.getByRole("button",{name:copy.next,exact:true})).toBeEnabled();
      await expect(choice.getByRole("group")).toHaveCount(2);
      expect(await choice.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      const back = choice.getByRole("button", {name:copy.back, exact:true});
      const dock = choice.getByTestId("training-sense-card-dock");
      await expect(dock).toContainText(copy.back);
      const bounds = await back.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(568);
      // Editing either direction remains local until Next.
      const learning = choice.getByRole("group").filter({has: page.getByRole("button",{name:copy.markKnown,exact:true})});
      await learning.locator("strong").first().scrollIntoViewIfNeeded();
      const preview = await learning.locator("strong").first().boundingBox();
      expect(preview).not.toBeNull();
      await page.mouse.click(preview!.x + preview!.width / 2, preview!.y + preview!.height / 2);
      await expect(choice.getByText(copy.known,{exact:true})).toHaveCount(2);
      expect(fixture.requests.knownChoices).toHaveLength(0);
      await page.screenshot({path:testInfo.outputPath(`known-${side}.png`)});
      await choice.getByRole("button",{name:copy.back,exact:true}).click();
      await expect(choice).toHaveCount(0);
      await expect(stage).toHaveAttribute("data-side",side);
      await expect(opener).toBeFocused();
    }
    expect(fixture.requests.knownChoices).toHaveLength(0);
    expect(fixture.requests.progressActions).toHaveLength(0);
  });
}

for (const both of [false,true]) {
  test(`Next saves ${both ? "both directions" : "current direction"} once and advances`,async({page})=>{
    const fixture=await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:"answer",useUuidEntryIds:true,useUuidSessionId:true,settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:"en"}}});
    const copy=getUiMessages("en").trainingSession.knownChoice;
    await page.getByRole("button",{name:/^Start training$/i}).click();
    const stage=page.getByTestId("training-sense-card-stage");
    await expect(stage).toBeVisible();
    const first=fixture.requests.currentCards.acknowledgements.at(-1)!;
    await stage.getByRole("button",{name:copy.markKnown,exact:true}).click();
    const choice=page.getByRole("region",{name:copy.choiceLabel,exact:true});
    await expect(choice.getByRole("button",{name:copy.next,exact:true})).toBeEnabled();
    const currentLabel=first.cardTypeId==="word-to-definition"?copy.direct:copy.reverse;
    const siblingLabel=first.cardTypeId==="word-to-definition"?copy.reverse:copy.direct;
    const current=choice.getByRole("group",{name:currentLabel,exact:true});
    const sibling=choice.getByRole("group",{name:siblingLabel,exact:true});
    await expect(current).toHaveAttribute("data-motion","mark");
    await expect(current).not.toHaveCSS("animation-name","none");
    await expect(sibling).toHaveCSS("animation-name","none");
    if(both){
      await sibling.getByRole("button",{name:copy.markKnown,exact:true}).click();
      await expect(sibling).toHaveAttribute("data-motion","mark");
      await expect(sibling).not.toHaveCSS("animation-name","none");
    }
    expect(fixture.requests.knownChoices).toHaveLength(0);
    await choice.getByRole("button",{name:copy.next,exact:true}).click();
    await expect(choice).toHaveCount(0);
    await expect(stage).toBeVisible();
    expect(fixture.requests.knownChoices).toHaveLength(1);
    expect(fixture.requests.knownChoices[0]).toMatchObject({entryId:first.entryId,trainingSessionId:first.sessionId,currentDirection:first.cardTypeId,
      knownDirections:both?["word-to-definition","definition-to-word"]:[first.cardTypeId],revision:"a".repeat(64)});
    expect(fixture.requests.knownChoices[0].clientEventId).toMatch(/^[a-f0-9-]{36}$/);
    expect(fixture.requests.currentCards.acknowledgements.at(-1)!.entryId).not.toBe(first.entryId);
    expect(fixture.requests.progressActions).toHaveLength(0);
  });
}

test.describe("touch target", () => {
  test.use({hasTouch:true});
  test("tapping an example toggles and restores its draft", async ({page}) => {
    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:"reduce"});
    await setupAuthenticatedTrainingAttributionPage(page,0,{visualProfile:"answer",useUuidEntryIds:true,useUuidSessionId:true,settingsOverrides:{preferences:{onboardingCompleted:true,onboardingLanguage:"en"}}});
    const copy=getUiMessages("en").trainingSession.knownChoice;
    await page.getByRole("button",{name:/^Start training$/i}).click();
    await page.getByTestId("training-sense-card-stage").getByRole("button",{name:copy.markKnown,exact:true}).click();
    const choice=page.getByRole("region",{name:copy.choiceLabel,exact:true});
    await expect(choice.getByRole("button",{name:copy.next,exact:true})).toBeEnabled();
    const group=choice.getByRole("group").filter({has:page.getByRole("button",{name:copy.markKnown,exact:true})});
    const groupLabel=await group.getAttribute("aria-label");
    const target=choice.getByRole("group",{name:groupLabel!,exact:true});
    for (const action of [copy.markKnown,copy.returnToLearning]) {
      const example=target.locator("strong").first();
      await example.scrollIntoViewIfNeeded();
      const box=await example.boundingBox();
      expect(box).not.toBeNull();
      await page.touchscreen.tap(box!.x+box!.width/2,box!.y+box!.height/2);
      await expect(target.getByRole("button",{name:action===copy.markKnown?copy.returnToLearning:copy.markKnown,exact:true})).toBeVisible();
    }
  });
});
