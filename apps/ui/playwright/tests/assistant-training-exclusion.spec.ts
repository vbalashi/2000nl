import { expect, test } from "@playwright/test";
import { localizedField } from "../../lib/i18n/catalog";
import { platformV2Message } from "../../lib/platform/platformV2ClientI18n";
import { getUiMessages } from "../../lib/uiMessages";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const copy = getUiMessages("en").trainingSession.knownChoice;
for (const mode of ["word-to-definition", "definition-to-word"] as const) {
  test(`Chat opens the current ${mode} choice, Back cancels and Next advances once`, async ({ page }) => {
    const direct = mode === "word-to-definition";
    await page.setViewportSize({ width: direct ? 390 : 1240, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const questions: {entryId:string; cardTypeId:string; cardSide:string; canOpenExclusion:boolean}[] = [];
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed:true } });
      questions.push(route.request().postDataJSON().screenContext);
      return route.fulfill({ json: { mode:"provider", message:"Review the available directions.", suggestions:[],
        ...(questions.length === 1 ? {appAction:"exclude_meaning"} : {}) } });
    });
    const {requests} = await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile:"answer", useUuidEntryIds:true, useUuidSessionId:true, sessionCardMode:mode,
      transformLookupGroup: group => {
        const fixture = structuredClone(group);
        for (const entry of fixture.entries) {
          if (entry.kind !== "sense-card" || !entry.card) continue;
          entry.card.cardTypeId = mode;
          for (const capability of entry.capabilities) {
            if (capability.target.kind === "sense-card") capability.target.cardTypeId = mode;
          }
        }
        return fixture;
      },
      settingsOverrides:{training_mode:mode, modes_enabled:[mode], preferences:{onboardingCompleted:true,onboardingLanguage:"en"}},
    });
    await page.getByRole("button", {name:"Start training",exact:true}).click();
    const stage = page.getByTestId("training-sense-card-stage");
    if (!direct) await stage.getByRole("button", {name:platformV2Message("en","senseCard.answer.show"),exact:true}).click();
    const side = direct ? "face" : "answer";
    await expect(stage).toHaveAttribute("data-side",side);
    const trigger = page.locator('[data-tour="global-assistant"]:visible').last();
    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox",{name:"Message to the assistant"});
    const review = panel.getByRole("button",{name:localizedField("personalAssistant","excludeMeaningAction").en,exact:true});
    const choice = page.getByRole("region",{name:copy.choiceLabel,exact:true});
    const current = choice.getByRole("group",{name:direct ? copy.direct : copy.reverse,exact:true});
    const other = choice.getByRole("group",{name:direct ? copy.reverse : copy.direct,exact:true});
    await trigger.click();
    await composer.fill("Exclude this meaning from the current direction");
    await composer.press("Enter");
    await expect(review).toBeVisible();
    expect(questions[0]).toMatchObject({cardSide:direct ? "front" : "back",cardTypeId:mode,canOpenExclusion:true});
    const entryId = questions[0].entryId;
    for (const confirm of [false,true]) {
      await review.click();
      await expect(choice).toHaveAttribute("data-side",side);
      await expect(current.getByRole("button",{name:copy.returnToLearning,exact:true})).toBeVisible();
      await expect(other.getByRole("button",{name:copy.markKnown,exact:true})).toBeVisible();
      expect(requests.knownChoices).toHaveLength(0);
      if (confirm) {
        await choice.getByRole("button",{name:copy.next,exact:true}).click();
      } else {
        await other.getByRole("button",{name:copy.markKnown,exact:true}).click();
        await choice.getByRole("button",{name:copy.back,exact:true}).click();
        await expect(stage).toHaveAttribute("data-side",side);
        expect(requests.knownChoices).toHaveLength(0);
        await trigger.click();
        await expect(review).toBeVisible();
      }
    }
    await expect(choice).toHaveCount(0);
    await expect(stage).toHaveAttribute("data-side","face");
    expect(requests.knownChoices).toEqual([expect.objectContaining({entryId,currentDirection:mode,knownDirections:[mode]})]);
    expect(requests.progressActions).toHaveLength(0);
    await trigger.click();
    await composer.fill("What is on this new card?");
    await composer.press("Enter");
    await expect.poll(()=>questions.length).toBe(2);
    expect(questions[1].entryId).not.toBe(entryId);
    await expect(review).toHaveCount(0);
  });
}
