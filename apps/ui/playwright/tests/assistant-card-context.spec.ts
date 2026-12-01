import { expect, test } from "@playwright/test";
import { platformV2Message } from "../../lib/platform/platformV2ClientI18n";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

for (const width of [390, 1240]) {
  test(`Global chat follows the training card on both sides at ${width}px`, async ({ page }) => {
    await page.setViewportSize({width, height: 900});
    const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
    const mode = width === 390 ? "word-to-definition" : "definition-to-word";
    const reads: string[] = [];
    const questions: {word:string; definition:string; screenContext?:{entryId:string; cardSide:string; editable:boolean; examples:string[]; exercise:{prompt:string; answer:string}}}[] = [];
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json:{ userId, allowed:true } });
      questions.push(route.request().postDataJSON());
      return route.fulfill({ json:{ mode:"provider", message:"Explanation", offerNote:true, suggestions:[] } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile:"answer", useUuidEntryIds:true, useUuidSessionId:true,
      sessionCardMode:mode,
      transformLookupGroup: group => {
        const fixture = structuredClone(group);
        fixture.dictionary.isOwnPersonal = width === 1240;
        for (const entry of fixture.entries) {
          if (entry.kind !== "sense-card" || !entry.card) continue;
          entry.authorActions = { canEditPersonal: width === 1240, canArchive: false };
          entry.card.cardTypeId = mode;
          for (const capability of entry.capabilities) {
            if (capability.target.kind === "sense-card") capability.target.cardTypeId = mode;
          }
        }
        return fixture;
      },
      settingsOverrides:{training_mode:mode, modes_enabled:[mode], preferences:{onboardingCompleted:true,onboardingLanguage:"en"}},
    });
    await page.route("**/rpc/read_personal_article_editor_v1", route => {
      const id = route.request().postDataJSON().p_anchor;
      reads.push(id);
      return route.fulfill({ json: {revision:"a".repeat(64),entries:[{id,headword:questions[0].word,raw:{definition:questions[0].definition}}]} });
    });
    await page.getByRole("button", {name:"Start training",exact:true}).click();
    const stage = page.getByTestId("training-sense-card-stage");
    const trigger = page.locator('[data-tour="global-assistant"]:visible').last();
    const panel = page.locator("#global-assistant-panel");
    for (const cardSide of ["front","back"] as const) {
      if (cardSide === "back") await stage.getByRole("button", {name:platformV2Message("en","senseCard.answer.show"),exact:true}).click();
      await expect(stage).toHaveAttribute("data-side",cardSide === "front" ? "face" : "answer");
      await trigger.click();
      const composer = panel.getByRole("textbox",{name:"Message to the assistant"});
      await composer.fill("Explain the meaning on this card");
      await composer.press("Enter");
      await expect.poll(() => questions.length).toBe(cardSide === "front" ? 1 : 2);
      const body = questions.at(-1)!;
      expect(body.screenContext).toMatchObject({cardSide, editable:width === 1240, entryId:expect.any(String), examples:expect.any(Array)});
      expect(body.definition.trim()).toBeTruthy();
      const exercise = body.screenContext?.exercise;
      expect(exercise?.[mode === "definition-to-word" ? "answer" : "prompt"]).toContain(body.word);
      expect(exercise?.[mode === "definition-to-word" ? "prompt" : "answer"]).toBe(body.definition);
      const label = panel.getByRole("status").filter({hasText:exercise!.prompt});
      await expect(label).toHaveText(cardSide === "front" ? exercise!.prompt : [exercise!.prompt,exercise!.answer].join(" · "));
      if (cardSide === "front") {
        await expect(panel).not.toContainText(exercise!.answer);
        if (mode === "definition-to-word") {
          await expect(panel.getByRole("button",{name:`Edit card · ${exercise!.prompt}`,exact:true})).toBeVisible();
          await expect(panel.getByRole("button",{name:`Edit card · ${body.word}`,exact:true})).toHaveCount(0);
        }
      }
      else await expect(panel.getByRole("log")).not.toContainText(exercise!.answer);
      await expect(panel.getByText("Explanation",{exact:true}).last()).toBeVisible();
      if (width === 1240 && cardSide === "back") {
        await panel.getByRole("button",{name:`Edit card · ${body.word}`,exact:true}).last().click();
        await expect.poll(() => reads).toEqual([body.screenContext!.entryId]);
      } else {
        await panel.getByRole("button",{name:"Close assistant",exact:true}).click();
      }
    }
    expect(questions[0].screenContext?.entryId).toBe(questions[1].screenContext?.entryId);
    if (mode === "word-to-definition") {
      const learn = stage.getByRole("button",{name:/^Start learning$|^Learn$/i});
      await (await learn.isVisible() ? learn : stage.getByRole("button",{name:"Good",exact:true})).click();
      await expect(stage).toHaveAttribute("data-side","face");
      await trigger.click();
      const composer = panel.getByRole("textbox",{name:"Message to the assistant"});
      await composer.fill("Explain this next card");
      await composer.press("Enter");
      await expect.poll(() => questions.length).toBe(3);
      expect(questions[2].screenContext).toMatchObject({cardSide:"front",entryId:expect.any(String)});
      expect(questions[2].screenContext?.entryId).not.toBe(questions[0].screenContext?.entryId);
    }
  });
}
