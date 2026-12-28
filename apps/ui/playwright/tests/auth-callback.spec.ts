import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, getSupabaseStorageKey } from "../utils/supabaseTestSession";

test("PKCE callback exchanges once and reaches the app without auth_failed", async ({ page }) => {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.pathname.startsWith("/api/")
      ? route.continue() : route.abort();
  });
  await setupAuthenticatedTrainingAttributionPage(page, 0, { deferNavigation: true, visualProfile: "answer" });
  let exchanges = 0;
  await page.route("**/auth/v1/token?grant_type=pkce", async route => {
    exchanges++;
    const body = route.request().postDataJSON();
    if (exchanges !== 1 || body.code_verifier !== "synthetic-verifier") {
      return route.fulfill({ status: 400, json: { error: "invalid_request", error_description: "code verifier already consumed" } });
    }
    await route.fulfill({ json: buildFakeSupabaseSession({ id: "training-attribution-user", email: "test@2000nl.test" }) });
  });
  await page.addInitScript(key => {
    localStorage.setItem(key + "-code-verifier", JSON.stringify("synthetic-verifier"));
  }, getSupabaseStorageKey());
  await page.goto("/auth/callback?code=synthetic-single-use-code");
  await page.waitForURL(url => url.pathname === "/");
  await expect(page.getByRole("button", { name: /^(Start training|Training starten|Начать тренировку)$/ })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("error")).toBeNull();
  expect(exchanges).toBe(1);
});

for (const outcome of ["approve", "cancel"] as const) {
  test(`first Google sign-in resumes Connect and can ${outcome}`, async ({ page, baseURL }) => {
    const colorScheme = outcome === "approve" ? "dark" : "light";
    await page.emulateMedia({ colorScheme });
    const callback = "https://audiofilms-fixture.invalid/callback";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: "audiofilms_web",
      redirect_uri: callback,
      scope: "platform:read platform:write offline_access",
      state: "audiofilms-state+fixture",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update("audiofilms-fixture-verifier").digest("base64url"),
    });
    let googleChallenge = "";
    let exchanges = 0;
    let metadataReads = 0;
    let approvals = 0;
    await page.addInitScript(() => localStorage.setItem("onboarding_language", "en"));

    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.origin === baseURL && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
    });
    await page.route("**/auth/v1/authorize?**", (route) => {
      const url = new URL(route.request().url());
      expect(url.searchParams.get("provider")).toBe("google");
      expect(url.searchParams.get("redirect_to")).toBe(`${baseURL}/auth/callback`);
      googleChallenge = url.searchParams.get("code_challenge") ?? "";
      expect(googleChallenge).not.toBe("");
      return route.fulfill({ status: 302, headers: { location: `${baseURL}/auth/callback?code=google-fixture-code` } });
    });
    await page.route("**/auth/v1/token?grant_type=pkce", (route) => {
      exchanges++;
      const { auth_code, code_verifier } = route.request().postDataJSON();
      expect(auth_code).toBe("google-fixture-code");
      expect(createHash("sha256").update(code_verifier).digest("base64url")).toBe(googleChallenge);
      return route.fulfill({ json: buildFakeSupabaseSession({ id: "audiofilms-user", email: "audiofilms@2000nl.test" }) });
    });
    await page.route("**/api/connect/clients/audiofilms_web?**", (route) => {
      metadataReads++;
      const query = new URL(route.request().url()).searchParams;
      expect(query.get("redirect_uri")).toBe(callback);
      expect(query.get("scope")).toBe(params.get("scope"));
      return route.fulfill({ json: {
        clientId: "audiofilms_web", displayName: "AudioFilms Fixture", clientType: "server_web_app",
        redirectUri: callback, requiresPkce: true, scopes: [
          { id: "platform:read", label: "Read" },
          { id: "platform:write", label: "Write" },
          { id: "offline_access", label: "Offline access" },
        ],
      } });
    });
    await page.route("**/api/connect/authorize/approve", (route) => {
      approvals++;
      expect(route.request().postDataJSON()).toEqual({
        clientId: "audiofilms_web", redirectUri: callback, scope: params.get("scope"),
        state: params.get("state"), codeChallenge: params.get("code_challenge"), codeChallengeMethod: "S256",
      });
      return route.fulfill({ json: { redirectTo: `${callback}?${new URLSearchParams({
        state: params.get("state")!, code: "audiofilms-fixture-code",
      })}` } });
    });
    await page.route(`${callback}?**`, (route) => route.fulfill({ body: "AudioFilms fixture callback" }));

    await page.goto(`/connect/authorize?${params}`);
    const google = page.getByRole("button", { name: /Google/ });
    await expect(google).toBeVisible();
    const brandPage = page.locator('[data-connect-brand="audiofilms"]');
    if (colorScheme === "dark") await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(brandPage.locator("form button")).toHaveCSS("background-color", "rgb(255, 209, 102)");
    await expect(brandPage).toHaveCSS("background-color", "rgb(17, 18, 21)");
    const guestMetadataReads = metadataReads;
    // The callback loads another document before returning to Connect.
    // Verify the exchange and the resumed client read separately from rendering.
    const exchange = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/auth/v1/token" && response.request().method() === "POST");
    await google.click();
    expect((await exchange).ok()).toBe(true);
    await expect.poll(() => metadataReads).toBeGreaterThan(guestMetadataReads);
    await expect(page.getByRole("heading", { name: /AudioFilms Fixture/ })).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(Object.fromEntries(params));
    expect(exchanges).toBe(1);
    expect(guestMetadataReads).toBeGreaterThan(0);
    expect(metadataReads).toBeGreaterThan(guestMetadataReads);
    expect(approvals).toBe(0);
    await expect(page.getByText("Dictionary and progress")).toBeVisible();
    await expect(page.getByText("Add words to practice, group them in personal collections by video and record review results.")).toBeVisible();
    await expect(page.getByText("Access between visits")).toBeVisible();
    await expect(brandPage).toHaveCSS("background-color", "rgb(17, 18, 21)");
    await expect(page.getByRole("button", { name: "Connect AudioFilms Fixture", exact: true }))
      .toHaveCSS("background-color", "rgb(255, 209, 102)");
    const buttonName = outcome === "approve" ? "Connect AudioFilms Fixture" : "Don’t connect";
    await page.getByRole("button", { name: buttonName, exact: true }).click();
    await expect(page).toHaveURL((url) => url.origin + url.pathname === callback);
    const result = new URL(page.url()).searchParams;
    expect(result.get("state")).toBe(params.get("state"));
    expect(result.get("error")).toBe(outcome === "cancel" ? "access_denied" : null);
    expect(result.get("code")).toBe(outcome === "approve" ? "audiofilms-fixture-code" : null);
    expect(approvals).toBe(outcome === "approve" ? 1 : 0);
  });
}
