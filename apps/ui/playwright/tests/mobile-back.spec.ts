import {expect, test} from "@playwright/test";
import {setupAuthenticatedTrainingAttributionPage} from "../support/trainingAttributionHarness";

test.use({viewport:{width:390,height:844}, hasTouch:true, isMobile:true});

test("@pilot Back releases the top dialog before leaving the training editor", async ({page}) => {
  const fixture = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile:"answer",
    settingsOverrides:{preferences:{onboardingCompleted:true, onboardingLanguage:"en"}},
  });
  const button = (name:string) => page.getByRole("button", {name, exact:true});
  const create = button("Create training");
  await create.tap();
  const save = button("Save training");
  await save.tap();
  const dialog = page.getByRole("dialog", {name:"Save training"});
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("style", /overflow:\s*hidden/);
  await save.tap();
  await dialog.evaluate(element => (element as HTMLDialogElement).requestClose());
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.__backLayer)).toBe(1);
  await page.goBack();
  await expect(create).toBeVisible();
  await create.tap();
  await expect(save).toBeVisible();
  expect(fixture.requests.progressActions).toHaveLength(0);
});

test("@pilot Back returns through settings and does not strand a hidden modal after reload", async ({page}) => {
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile:"answer",
    settingsOverrides:{preferences:{onboardingCompleted:true, onboardingLanguage:"en"}},
  });
  const button = (name:string) => page.getByRole("button", {name, exact:true});
  await button("Settings").tap();
  await button("Languages").tap();
  await button("Add language").tap();
  await expect(page.locator("dialog:modal")).toHaveCount(1);
  await page.goBack();
  await expect(button("Add language")).toBeVisible();
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  await page.goBack();
  await button("Languages").tap();
  await button("Add language").tap();
  await expect(page.locator("dialog:modal")).toHaveCount(1);
  await page.reload();
  await expect(button("Languages")).toBeVisible();
  await expect.poll(() => page.evaluate(() => history.state?.__backLayer)).toBeUndefined();
  await page.locator('[data-app-mobile-navigation="tabs"]').getByRole("button", {name:"Library"}).tap();
  await expect(page).toHaveURL(/destination=library/);
});
