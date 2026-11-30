import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

test.use({ launchOptions: {
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
} });

for (const viewport of [{ width: 1100, height: 830 }, { width: 390, height: 844 }]) {
  test(`Assistant retry, card and feedback at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
    const attempts: { trace: string; id: string }[] = [];
    const votes: Record<string, unknown>[] = [];
    const diagnostics: Record<string, unknown>[] = [];
    const networkFailure = viewport.width > 700;
    const failure = networkFailure ? "client_request_failed" : "provider_timeout";

    await page.route("**/api/library/card-assistant/diagnostics", route => {
      diagnostics.push(route.request().postDataJSON());
      return route.fulfill({ json: { recorded: true } });
    });

    await page.route("**/api/library/card-assistant", route => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      const headers = request.headers();
      attempts.push({ trace: headers["x-dilum-assistant-trace"], id: headers["x-dilum-assistant-attempt"] });
      if (attempts.length === 1) {
        return networkFailure ? route.abort("connectionreset") : route.fulfill({ status: 502, json: { error: failure } });
      }
      return route.fulfill({ json: {
        mode: "provider", message: "Hier is een voorstel.", feedback: { ref: "test", journey: "draft" },
        suggestions: [
          { kind: "definition", text: "een klein voorwerp om notities te bewaren" },
          { kind: "example", text: "Ik schrijf het adres in het notitieboek." },
          { kind: "partOfSpeech", text: "zn" }, { kind: "nounArticle", text: "het" },
        ],
      } });
    });
    await page.route("**/api/library/card-assistant/feedback", route => {
      votes.push(route.request().postDataJSON());
      return route.fulfill({ json: { saved: true } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.getByRole("button", { name: "Add your own word", exact: true }).click();
    await page.getByRole("button", { name: "Edit word", exact: true }).click();
    const word = page.getByRole("textbox", { name: "Edit word", exact: true });
    await word.fill("notitieboek");
    await word.press("Enter");
    await page.getByRole("button", { name: "Ask AI", exact: true }).click();
    const composer = page.getByRole("textbox", { name: "Message to the assistant" });
    await composer.fill("Maak een kaart voor dit woord.");
    await composer.press("Enter");
    await page.getByRole("button", { name: "Retry", exact: true }).click();

    const applyAll = page.getByRole("button", { name: "Apply all", exact: true });
    await expect(applyAll).toBeVisible();
    await applyAll.click();
    await expect(page.getByRole("button", { name: "Save meaning", exact: true })).toBeEnabled();
    expect(attempts).toHaveLength(2);
    expect(attempts[1].trace).toBe(attempts[0].trace);
    expect(attempts[0].id).not.toBe(attempts[1].id);
    if (networkFailure) {
      await expect.poll(() => diagnostics[0]).toMatchObject({
        traceId: attempts[0].trace, attemptId: attempts[0].id, reason: failure,
      });
    }

    await page.getByRole("button", { name: "Unhelpful answer", exact: true }).click();
    const feedback = page.getByRole("group", { name: "What went wrong?" });
    await expect(feedback.getByRole("checkbox", { name: "Attach chat history to this feedback" })).toBeChecked();
    await expect(feedback.getByRole("button", { name: "Wrong meaning" })).toHaveCount(0);
    const comment = feedback.getByRole("textbox");
    await comment.fill("The first attempt timed out.");
    await feedback.getByRole("button", { name: "Dictate", exact: true }).click();
    await expect(feedback.getByRole("button", { name: "Stop dictation", exact: true })).toBeEnabled();
    await expect(feedback.locator("canvas")).toBeVisible();
    await feedback.getByRole("button", { name: "Cancel dictation", exact: true }).click();
    await feedback.getByRole("button", { name: "Send feedback", exact: true }).click();
    await expect.poll(() => votes[1]).toMatchObject({
      includeHistory: true, comment: "The first attempt timed out.",
      history: [
        { traceId: attempts[0].trace, attemptId: attempts[0].id, failure },
        { traceId: attempts[1].trace, attemptId: attempts[1].id, answer: "Hier is een voorstel." },
      ],
    });
  });
}
