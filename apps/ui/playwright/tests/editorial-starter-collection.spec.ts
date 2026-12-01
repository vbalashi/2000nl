import { expect, test } from "@playwright/test";
import { multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const starterId = "12200000-0000-4000-8000-000000000010";

test("an empty personal catalog still shows the Dutch editorial starter on mobile @received-group-catalog", async ({ page }) => {
  await page.setViewportSize({ width: 350, height: 844 });
  await setupAuthenticatedTrainingAttributionPage(page, 0, {
    devTestLogin: false,
    visualProfile: "answer",
    settingsOverrides: { preferences: { onboardingLanguage: "en" } },
  });
  await page.route("**/rest/v1/rpc/get_available_word_lists", route => route.fulfill({
    json: route.request().postDataJSON().p_list_type === "user" ? [] : [
      { id: starterId, is_starter: true, name: "Dilum 100", language_code: "nl", word_list_items: [{ count: 389 }] },
      { id: "12200000-0000-4000-8000-000000000011", name: "Other curated collection", language_code: "nl" },
    ],
  }));
  await page.route("**/api/library/collection-labels", route => route.fulfill({
    json: { revision: 0, labels: [], assignments: [] },
  }));
  await page.route("**/api/library/collections/catalog?*", route => route.fulfill({
    json: { revision: 0, collections: [], nextCursor: null },
  }));
  await page.route("**/api/library/shared-collections/owned?*", route => route.fulfill({
    json: { collections: [], nextCursor: null },
  }));
  await page.route("**/api/library/label-sharing/catalog", route => route.fulfill({
    json: { owned: [], received: [] },
  }));
  await page.route("**/api/library/search", route => {
    const body = route.request().postDataJSON();
    return route.fulfill({ json: {
      contractVersion: "platform-lookup-v2", query: body.query ?? "", request: body,
      groups: [multiSenseBankGroup], page: { selectedTierComplete: true, nextGroupCursor: null },
      librarySearch: { totalGroups: 1, totalMeanings: 2, unavailableEntryCount: 0, selectedTierComplete: true },
    } });
  });

  await page.reload();
  await page.locator('[data-app-mobile-navigation="tabs"]').getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Collections", exact: true }).click();

  const catalog = page.getByTestId("personal-collections").getByRole("region", { name: "Collections" });
  const starter = catalog.getByRole("article").filter({ hasText: "Dilum 100" });
  const title = starter.getByRole("button", { name: /Dilum 100 · by Dilum Labs/ });
  await expect(title).toBeVisible();
  await expect(starter.getByText("389 meanings")).toBeVisible();
  await expect(starter.locator("svg")).toHaveCount(1);
  await expect(catalog.getByText(/No collections yet|Other curated collection/)).toHaveCount(0);

  const search = catalog.getByRole("textbox", { name: "Search collections" });
  await search.fill("unrelated");
  await expect(starter).toHaveCount(0);
  await search.fill("dilum");
  await expect(starter).toBeVisible();

  await catalog.getByRole("button", { name: "All collections" }).click();
  await page.getByRole("button", { name: "Unlabelled", exact: true }).filter({ visible: true }).click();
  await expect(starter).toHaveCount(0);
  await catalog.getByRole("button", { name: "Unlabelled" }).click();
  await page.getByRole("button", { name: "All collections", exact: true }).filter({ visible: true }).click();
  await title.click();
  const details = page.getByRole("dialog", { name: "Collections" });
  await expect(details.getByRole("heading", { name: "Dilum 100" })).toBeVisible();
  await expect(details.getByText("by Dilum Labs")).toBeVisible();
  await expect(details.getByText("389 meanings")).toBeVisible();

  const wordsRequest = page.waitForRequest(request => {
    if (!request.url().endsWith("/api/library/search") || request.method() !== "POST") return false;
    const material = request.postDataJSON().material;
    return material?.kind === "collection" && material.id === starterId && material.collectionType === "curated";
  });
  await details.getByRole("button", { name: "View words" }).click();
  await wordsRequest;
  await expect(page.getByRole("button", { name: "Words", exact: true })).toHaveAttribute("aria-current", "page");
});
