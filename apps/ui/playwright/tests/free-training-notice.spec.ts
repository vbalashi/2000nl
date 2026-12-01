import { expect, test } from "@playwright/test";
import { currentAvailabilityStudyDay } from "../../lib/training/availability/model";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test("a mobile Free learner can dismiss the collection notice or open Premium", async ({ page }, info) => {
  await page.setViewportSize({ width: 350, height: 720 });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false,
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingLanguage: "en" } },
  });

  const id = "22200000-0000-4000-8000-000000000010";
  await page.route("**/rest/v1/rpc/get_available_word_lists", route =>
    route.request().postDataJSON().p_list_type === "user"
      ? route.fulfill({ json: [{ id, name: "Mixed collection", language_code: "nl", user_word_list_items: [{ count: 2 }] }] })
      : route.fallback());
  await page.route("**/rest/v1/rpc/training_source_keys_v1", route =>
    route.fulfill({ json: [`user:${id}`, "curated:list-attribution"] }));
  const trainingCollection = { id, name: "Mixed collection", ownership: "owned", availableItemCount: 2 };
  await page.route("**/api/library/collections/training-catalog*", route => {
    if (route.request().method() === "POST") {
      const { collectionIds } = route.request().postDataJSON();
      return route.fulfill({ json: { collections: collectionIds.includes(id) ? [trainingCollection] : [] } });
    }
    const { searchParams } = new URL(route.request().url());
    return route.fulfill({
      json: { collections: searchParams.get("ownership") === "received" ? [] : [trainingCollection], nextCursor: null },
    });
  });
  await page.route("**/api/library/collection-labels", route => route.fulfill({
    json: { revision: 0, labels: [], assignments: [] },
  }));
  await page.route("**/api/training/availability", route => {
    const mixed = route.request().postDataJSON().draft.listValue === `user:${id}`;
    return route.fulfill({ json: {
      dueToday: 0, totalReviews: 0, newCards: 1, totalCards: 1, totalMeanings: 1, totalWords: 1,
      studyDay: currentAvailabilityStudyDay("UTC"), timezone: "UTC", asOf: new Date().toISOString(),
      freeMaterialLimited: true, collectionMeaningsOutsideFree: mixed ? 1 : 0,
    } });
  });

  await page.reload();
  await page.getByRole("button", { name: "Create training", exact: true }).click();
  await expect(page.getByRole("button", { name: "Explore Premium" })).toHaveCount(0);
  await page.locator('[data-builder-section="source"]').click();
  await page.getByRole("button", { name: "Mixed collection", exact: true }).click();

  const skipped = page.getByText("1 meaning will be skipped in this collection.");
  const upgrade = page.getByRole("button", { name: "Explore Premium" });
  const start = page.getByRole("button", { name: "Start training", exact: true });
  await expect(skipped).toBeVisible();
  await expect(start).toBeEnabled();
  expect((await skipped.boundingBox())!.x).toBeGreaterThan(0);
  expect((await upgrade.boundingBox())!.y).toBeLessThan((await start.boundingBox())!.y);
  await page.screenshot({ path: info.outputPath("free-training-notice.png"), style: "nextjs-portal { display: none; }" });
  await upgrade.click();
  const premium = page.getByRole("dialog");
  await expect(premium).toHaveAttribute("data-entry", "training");
  await premium.getByRole("button", { name: "Close", exact: true }).click();
  await expect(upgrade).toBeFocused();
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(skipped).toHaveCount(0);
  await expect(start).toBeEnabled();
});
