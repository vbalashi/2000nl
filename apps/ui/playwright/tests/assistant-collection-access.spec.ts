import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const owned = { id: "68100000-0000-4000-8000-000000000001", name: "Everyday practice", ownership: "owned", itemCount: 5 };
const received = { id: "68100000-0000-4000-8000-000000000002", name: owned.name, ownership: "received", itemCount: 10 };

for (const width of [320, 1240]) {
  test(`Losing access to the chosen collection blocks training at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { requests } = await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    const writes: string[] = [];
    page.on("request", req => {
      if (req.method() === "PUT" && req.url().endsWith("/api/training/setups")) writes.push(req.method());
    });
    let revoked = false;
    const revokedReads: string[][] = [];
    await page.route("**/api/library/collections/training-catalog**", route => {
      const available = revoked ? [owned] : [owned, received];
      const rows = available.map(({ id, name, ownership, itemCount }) => ({ id, name, ownership, availableItemCount: itemCount }));
      if (route.request().method() === "POST") {
        const ids: string[] = route.request().postDataJSON().collectionIds;
        if (revoked) revokedReads.push(ids);
        return route.fulfill({ json: { collections: rows.filter(row => ids.includes(row.id)) } });
      }
      return route.fulfill({ json: { collections: rows, nextCursor: null } });
    });
    await page.route("**/api/library/card-assistant", route =>
      route.fulfill({ json: route.request().method() === "GET" ? { userId, allowed: true } : {
        mode: "collectionSearch", message: "Choose a collection.", collections: [owned, received], suggestions: [],
      } }));

    await expect(page.getByRole("region", { name: "Saved Trainings" })).toBeVisible();
    await page.locator('[data-tour="global-assistant"]').click();
    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    await composer.fill("Create a training for me");
    await composer.press("Enter");
    await panel.getByRole("button", { name: /10 meanings · Everyday practice/ }).click();
    const open = panel.getByRole("button", { name: "Create training · Everyday practice" });
    await open.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("collection-choice.png") });
    await open.click();

    const start = page.getByRole("button", { name: "Start training", exact: true });
    const save = page.getByRole("button", { name: "Save training", exact: true });
    await expect(start).toBeEnabled();
    await save.click();
    const dialog = page.getByRole("dialog", { name: "Save training" });
    await dialog.getByRole("textbox").fill("Unsaved choice");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { name: owned.name, exact: true })).toBeVisible();
    expect(writes).toEqual([]);

    revoked = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => revokedReads.flat()).toContain(received.id);
    await expect(start).toBeDisabled();
    await expect(save).toBeDisabled();
    await expect(page.getByText("Selected material is unavailable. Choose another before starting.", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Custom training", exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("revoked-source.png") });
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Back to Training" }).click();
    await expect(page.getByRole("region", { name: "Saved Trainings" })).toBeVisible();
    expect(requests.sessionStarts).toHaveLength(0);
    expect(writes).toEqual([]);
  });
}
