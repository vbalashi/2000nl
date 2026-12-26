import { unlink, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const draft = "The weekly statistics chart is empty.";
const edited = "The weekly chart is empty after I finish a review.";

for (const width of [390, 1240]) {
  test(`Review, cancel and explicitly send a support draft from Statistics at ${width}px`, async ({ page, baseURL }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const submissions: { id: string; description: string }[] = [];
    const uploads: { name: string; type: string; bytes: Buffer }[] = [];
    const unexpected: string[] = [];
    const uiOrigin = new URL(baseURL!).origin;
    await page.route(url => url.protocol.startsWith("http") && url.origin !== uiOrigin, route => {
      unexpected.push(route.request().method() + " " + route.request().url());
      return route.abort();
    });
    await page.route(/\/api\/feedback\/|\/api\/library\/card-assistant\/feedback|github\.com\/.*\/issues/, async route => {
      const request = route.request();
      if (new URL(request.url()).pathname !== "/api/feedback/support" || request.method() !== "POST") {
        unexpected.push(request.method() + " " + request.url());
        return route.abort();
      }
      const form = await new Response(new Uint8Array(request.postDataBuffer()!), {
        headers: { "content-type": request.headers()["content-type"] },
      }).formData();
      for (const file of form.getAll("file")) {
        if (typeof file === "string") throw new Error("Expected an uploaded file");
        uploads.push({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
      }
      const id = String(form.get("id"));
      submissions.push({ id, description: String(form.get("description")) });
      return route.fulfill({ json: { id } });
    });
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      return route.fulfill({ json: {
        mode: "provider", message: "Review your feedback before sending it.", suggestions: [],
        appAction: "open_feedback", feedbackDraft: draft,
      } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });

    await page.getByRole("button", { name: "Progress", exact: true }).click();
    const progress = page.getByRole("region", { name: "Progress", exact: true });
    const statistics = progress.getByRole("button", { name: "Statistics", exact: true });
    await statistics.click();
    const form = page.getByRole("tabpanel", { name: "Send feedback", exact: true });
    const description = form.getByRole("textbox");
    const openFromChat = async () => {
      await page.locator('[data-tour="global-assistant"]:visible').last().click();
      const composer = page.locator("#global-assistant-panel").getByRole("textbox", { name: "Message to the assistant" });
      await composer.fill(`I want to report a problem: ${draft}`);
      await composer.press("Enter");
      await expect(form).toBeVisible();
    };

    await expect(statistics).toHaveAttribute("aria-pressed", "true");
    await openFromChat();
    await expect(description).toHaveValue(draft);
    await expect(form.getByText("To the 2000NL support team", { exact: true })).toBeVisible();
    await description.fill(edited);
    const capture = await page.screenshot({ path: info.outputPath("review-feedback.png") });
    expect(submissions).toEqual([]);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(statistics).toHaveAttribute("aria-pressed", "true");
    await expect(form).not.toBeVisible();
    expect(submissions).toEqual([]);

    await openFromChat();
    await expect(description).toHaveValue(edited);
    await expect(form.getByRole("button", { name: "Add to draft", exact: true })).toBeVisible();
    expect(submissions).toEqual([]);
    expect(unexpected).toEqual([]);
    if (width === 390) {
      // Model a mobile picker revoking the source file after the preview is ready.
      const source = info.outputPath("temporary-photo.png");
      await writeFile(source, capture);
      await form.locator('input[accept="image/*"]').setInputFiles(source);
      await expect(form.getByTitle("temporary-photo.png", { exact: true })).toBeVisible();
      await unlink(source);
    }
    await form.getByRole("button", { name: "Send feedback", exact: true }).click();
    await expect(form.getByText("Request received", { exact: true })).toBeVisible();
    const receipt = form.locator("code");
    await expect(receipt).toHaveText(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
    expect(uploads).toHaveLength(width === 390 ? 1 : 0);
    if (width === 390) {
      expect(uploads[0].name).toBe("temporary-photo.png");
      expect(uploads[0].type).toBe("image/png");
      expect(uploads[0].bytes.equals(capture)).toBe(true);
    }
    expect(submissions).toEqual([{ id: await receipt.innerText(), description: edited }]);
    expect(unexpected).toEqual([]);
  });
}
