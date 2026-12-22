import { expect, test } from "@playwright/test";
import type { SavedTraining, TrainingSetupsSnapshot } from "../../lib/training/setups/model";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";

for (const width of [320, 1240]) {
  test(`Start uses the saved changes to the training chosen in chat at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const main: SavedTraining = {
      id: "main-bank", name: "Bank practice", languageCode: "nl",
      draft: { scenarioId: "understanding", modes: ["word-to-definition"], cardFilter: "both",
        listValue: "curated:list-attribution", materialMode: "collection", newReviewRatio: 2,
        dateWindow: "all", sourceValue: "all", sessionSize: 5 },
    };
    const chosen = { ...main, id: "chosen-bank", draft: { ...main.draft, sessionSize: 20 } };
    let snapshot: TrainingSetupsSnapshot = {
      revision: 1, starterStatus: "not_applicable",
      document: { schemaVersion: 1, mainTrainingId: main.id, trainings: [main, chosen] },
    };
    const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.route("**/api/training/setups", route => {
      if (route.request().method() === "POST") return route.fulfill({ json: { status: "not_applicable" } });
      if (route.request().method() === "PUT") {
        const { expectedRevision, document } = route.request().postDataJSON();
        expect(expectedRevision).toBe(snapshot.revision);
        snapshot = { ...snapshot, revision: snapshot.revision + 1, document };
      }
      return route.fulfill({ json: snapshot });
    });
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      return route.fulfill({ json: { mode: "trainingSearch", message: "Choose a saved training to edit.", suggestions: [],
        trainings: snapshot.document.trainings.map(({ id, name, languageCode, draft }) =>
          ({ id, name, languageCode, sessionSize: draft.sessionSize })) } });
    });
    await page.reload();
    await expect(page.getByRole("region", { name: "Saved Trainings" })).toBeVisible();
    await page.locator('[data-tour="global-assistant"]').click();
    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    await composer.fill("Edit my Bank practice training");
    await composer.press("Enter");
    const option = panel.getByRole("button", { name: /Edit training.*Up to 20.*Bank practice/ });
    await option.scrollIntoViewIfNeeded();
    await page.screenshot({path: info.outputPath("saved-training-choice.png")});
    await option.click();
    await page.getByRole("button", { name: /^Session .*20/ }).click();
    const size = page.getByRole("slider", { name: "Session size" });
    await expect(size).toBeVisible();
    await size.press("ArrowRight");
    await expect(size).toHaveAttribute("aria-valuetext", "25 cards");
    await size.press("ArrowRight");
    await expect(page.getByRole("button", { name: /^Session .*30/ })).toBeVisible();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect.poll(() => snapshot.document.trainings).toEqual([
      main, { ...chosen, draft: { ...chosen.draft, sessionSize: 30 } },
    ]);
    await expect(page.getByRole("status", { name: "Unsaved changes" })).toHaveCount(0);
    expect(requests.sessionStarts).toHaveLength(0);
    await page.getByRole("button", { name: "Start training", exact: true }).click();
    await expect.poll(() => requests.sessionStarts).toEqual([expect.objectContaining({ p_session_size: "30" })]);
    await expect.poll(() => page.evaluate(owner =>
      JSON.parse(localStorage.getItem("2000nl:training-session:" + owner) ?? "null"), userId))
      .toMatchObject({ trainingId: chosen.id, sessionName: chosen.name, sessionSize: 30 });
    await expect(page.getByTestId("training-sense-card-v2")).toBeVisible();
    await page.screenshot({path: info.outputPath("started-training.png")});
  });
}
