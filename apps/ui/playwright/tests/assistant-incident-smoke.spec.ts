import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { installTestMicrophone } from "../support/testMicrophone";

test.beforeEach(async ({ page }) => { await installTestMicrophone(page); });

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
      if (votes.length === 2) return route.fulfill({ status: 503, json: { error: "unavailable" } });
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
    const composer = page.locator("#global-assistant-panel").getByRole("textbox", { name: "Message to the assistant" });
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
    await expect(feedback.locator("../..").getByRole("alert")).toBeVisible();
    await expect(comment).toHaveValue("The first attempt timed out.");
    await feedback.getByRole("checkbox", { name: "Attach chat history to this feedback" }).uncheck();
    await feedback.getByRole("button", { name: "Send feedback", exact: true }).click();
    await expect(feedback).toHaveCount(0);
    expect(votes).toHaveLength(3);
    expect(votes[2]).toMatchObject({ comment: "The first attempt timed out.", vote: "down" });
    expect(votes[2]).not.toHaveProperty("history");
    expect(votes[2]).not.toHaveProperty("includeHistory");
    expect(votes[1]).toMatchObject({
      includeHistory: true, comment: "The first attempt timed out.",
      history: [
        { traceId: attempts[0].trace, attemptId: attempts[0].id, failure },
        { traceId: attempts[1].trace, attemptId: attempts[1].id, answer: "Hier is een voorstel." },
      ],
    });
  });
}

for (const width of [390, 1100]) {
  test(`Global chat preserves long input and cancels dictation when cleared at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer",
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    let questions = 0;
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      questions++;
      return route.fulfill({ json: { mode: "provider", message: "OK", suggestions: [] } });
    });
    let transcriptions = 0;
    await page.route("**/api/audio/dictation", route => {
      expect(route.request().headers()["content-type"]).toBe("audio/wav");
      transcriptions++;
      return route.fulfill({ json: { text: "spoken words" } });
    });
    const launcher = page.locator('[data-tour="global-assistant"]').filter({ visible: true }).first();
    await launcher.focus();
    await launcher.press("Enter");
    const panel = page.locator("#global-assistant-panel");
    await expect(panel.locator("[data-card-header-close]")).toBeFocused();
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    const typed = "een voorbeeld ".repeat(120);
    await composer.fill(typed);
    await composer.press("Shift+Enter");
    const multiline = typed + "\n";
    await expect(composer).toHaveValue(multiline);
    const record = panel.getByRole("button", { name: "Dictate", exact: true });
    const stop = panel.getByRole("button", { name: "Stop dictation", exact: true });
    await record.click();
    await expect(stop).toBeEnabled();
    await expect(panel.locator("canvas")).toBeVisible();
    // Give MediaRecorder a complete audio packet before stopping the test microphone.
    await page.waitForTimeout(350);
    await stop.press("Escape");
    await expect(composer).toHaveValue(multiline + "spoken words");
    expect(transcriptions).toBe(1);
    expect(questions).toBe(0);
    await record.click();
    await expect(stop).toBeEnabled();
    await panel.getByRole("button", { name: "Clear history", exact: true }).click();
    await expect(record).toBeEnabled();
    await expect(composer).toHaveValue("");
    await expect(composer).toBeFocused();
    expect(transcriptions).toBe(1);
    await composer.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await expect(panel).toHaveAttribute("data-open", "true");
    await composer.press("Escape");
    await expect(launcher).toBeFocused();
    expect(questions).toBe(0);
  });
}
