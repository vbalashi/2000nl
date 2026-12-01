import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const timestamp = "2026-01-01T00:00:00Z";
const labelIds = {
  web: "aa100000-0000-4000-8000-000000000001",
  text: "aa100000-0000-4000-8000-000000000002",
  video: "aa100000-0000-4000-8000-000000000003",
  subtitles: "aa100000-0000-4000-8000-000000000004",
  youtube: "aa100000-0000-4000-8000-000000000005",
};
const personalTextId = "aa100000-0000-4000-8000-000000000006";
const collections = [
  { id: "ab100000-0000-4000-8000-000000000001", name: "Study material", itemCount: 6, labelIds: [labelIds.web] },
  { id: "ab100000-0000-4000-8000-000000000002", name: "Study material", itemCount: 4, labelIds: [labelIds.text] },
  { id: "ab100000-0000-4000-8000-000000000003", name: "Subtitled programme", itemCount: 5, labelIds: [labelIds.subtitles, labelIds.video] },
  { id: "ab100000-0000-4000-8000-000000000004", name: "YouTube lesson", itemCount: 3, labelIds: [labelIds.subtitles, labelIds.video, labelIds.youtube] },
  { id: "ab100000-0000-4000-8000-000000000005", name: "YouTube and web vocabulary", itemCount: 8, labelIds: [] },
  { id: "ab100000-0000-4000-8000-000000000006", name: "My notes", itemCount: 2, labelIds: [personalTextId] },
].map(row => ({ ...row, createdAt: timestamp, ownership: "owned", isShared: false }));

for (const width of [390, 1240]) {
  test(`Collections filter imported material by its assigned source label at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      visualProfile: "answer", settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    const labels = Object.entries(labelIds).map(([name, id]) => ({
      name, id, parent_id: null, description: "2000NL · " + name, created_at: timestamp, updated_at: timestamp,
    }));
    labels.push({ name: "text", id: personalTextId, parent_id:null, description:"Class notes", created_at:timestamp, updated_at:timestamp });
    await page.route("**/api/library/collection-labels", route => route.fulfill({ json: {
      revision: 1, labels, assignments: collections.flatMap(row =>
        row.labelIds.map(label_id => ({ label_id, collection_id: row.id }))),
    } }));
    const scopes: {scope: string|null; labelId: string|null}[] = [];
    await page.route("**/api/library/collections/catalog?*", route => {
      const params = new URL(route.request().url()).searchParams;
      const scope = params.get("scope");
      const labelId = params.get("labelId");
      scopes.push({ scope, labelId });
      const rows = scope === "all" ? collections : collections.filter(row => labelId && row.labelIds.includes(labelId));
      return route.fulfill({ json: {revision: 1, collections: rows, nextCursor: null} });
    });

    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.getByRole("navigation", { name: "Library", exact: true })
      .getByRole("button", { name: "Collections", exact: true }).click();
    const organizer = page.getByTestId("personal-collections");
    const results = organizer.getByRole("region", {name: "Collections", exact: true});
    await expect(results.getByRole("button", {name: "YouTube and web vocabulary", exact: true})).toBeVisible();

    let current = "All collections";
    for (const { name: label, id: labelId, description } of labels) {
      const optionName = label === "text" ? label + " · " + description : label;
      const mobile = width < 700;
      if (mobile) await results.getByRole("button", {name: current, exact: true}).click();
      const picker = mobile ? page.getByRole("dialog", {name: "Choose a label"}) : organizer.getByRole("complementary");
      const option = picker.getByRole("button", {name: optionName, exact: true});
      if (label === "text") {
        await expect(option.getByText(description, {exact: true})).toBeVisible();
        if (labelId === labelIds.text) await page.screenshot({path: info.outputPath("duplicate-labels.png")});
      } else {
        await expect(option.getByText(description, {exact: true})).toHaveCount(0);
      }
      await option.click();
      current = label;
      await expect.poll(() => scopes.at(-1)).toEqual({scope: "label", labelId});
      const matched = collections.filter(row => row.labelIds.includes(labelId));
      await expect(results.getByRole("article")).toHaveCount(matched.length);
      for (const row of matched) {
        const card = results.getByRole("article").filter({has: page.getByRole("button", {name: row.name, exact: true})});
        await expect(card).toContainText(row.itemCount + " meanings");
        await expect(card).toContainText(label);
      }
      await expect(results.getByRole("button", {name: "YouTube and web vocabulary", exact: true})).toHaveCount(0);
    }
  });
}
