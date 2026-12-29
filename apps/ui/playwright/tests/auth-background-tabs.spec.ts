import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { serviceTermsVersion } from "../../lib/legal/serviceTerms";
import { buildFakeSupabaseSession, getSupabaseStorageKey } from "../utils/supabaseTestSession";

const account = { id: "two-tab-test-user", email: "two-tabs@example.test" };
const storageKey = getSupabaseStorageKey();
const lockName = `lock:${storageKey}`;
const redirectUri = "https://audiofilms.example.test/callback";
const connectUrl = `/connect/authorize?${new URLSearchParams({
  client_id: "audiofilms_server",
  redirect_uri: redirectUri,
  scope: "platform:read",
  state: "synthetic-oauth-state",
  response_type: "code",
  code_challenge: "a".repeat(43),
  code_challenge_method: "S256",
})}`;

function testSession(user = account) {
  const session = buildFakeSupabaseSession(user);
  session.user.app_metadata = { dilum_terms_version: serviceTermsVersion };
  return session;
}

async function setup(context: BrowserContext, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const authRequests: string[] = [];
  const approvals: Array<{ bearer: string | null; body: Record<string, unknown> }> = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.startsWith("/auth/v1/")) {
      authRequests.push(url.pathname + url.search);
      if (url.pathname === "/auth/v1/otp") return route.fulfill({ json: {} });
      if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
        return route.fulfill({ json: { ...testSession(), refresh_token: "synthetic-rotated-token" } });
      }
      if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
        const { auth_code, code_verifier } = request.postDataJSON();
        if (auth_code === "synthetic-code" && code_verifier === "synthetic-verifier") {
          return route.fulfill({ json: testSession() });
        }
        return route.fulfill({ status: 400, json: { error: "invalid_grant" } });
      }
      if (url.pathname === "/auth/v1/verify") return route.fulfill({ json: testSession() });
      return route.abort();
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/synthetic-auth-lock-owner") {
      return route.fulfill({ contentType: "text/html", body: "<title>Auth lock owner</title>" });
    }
    if (url.pathname === "/api/admission") return route.fulfill({ json: { enabled: true, status: "pending" } });
    if (url.pathname === "/api/connect/clients/audiofilms_server") {
      return route.fulfill({ json: {
        clientId: "audiofilms_server", displayName: "AudioFilms", redirectUri,
        clientType: "confidential", requiresPkce: true,
        scopes: [{ id: "platform:read", label: "Read dictionary" }],
      } });
    }
    if (url.pathname === "/api/connect/authorize/approve") {
      approvals.push({ bearer: await request.headerValue("authorization"), body: request.postDataJSON() });
      return route.fulfill({ json: { redirectTo: "/synthetic-connect-complete" } });
    }
    if (url.pathname === "/synthetic-connect-complete") {
      return route.fulfill({ contentType: "text/html", body: "<title>Connected</title>" });
    }
    if (url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  return { authRequests, approvals };
}

// Hold the same native exclusive lock as auth-js from a second page. Chrome's
// lifecycle command suspends that page while the foreground can still run.
async function holdAuthLock(owner: Page) {
  await owner.evaluate((name) => new Promise<void>((acquired) => {
    void navigator.locks.request(name, () => {
      const held = new Promise<void>((release) => {
        window.addEventListener("release-test-auth-lock", () => release(), { once: true });
      });
      acquired();
      return held;
    });
  }), lockName);
}

async function waitForQueuedAuthLock(page: Page) {
  await expect.poll(() => page.evaluate(async (name) => {
    const locks = await navigator.locks.query();
    return locks.held?.some((lock) => lock.name === name)
      && locks.pending?.some((lock) => lock.name === name);
  }, lockName)).toBe(true);
}

test("Connect recovers when the frozen lock owner resumes and waits for explicit consent", async ({ context, page, baseURL, browserName }) => {
  test.skip(browserName !== "chromium", "Freezing one page uses Chromium CDP");
  const { authRequests, approvals } = await setup(context, baseURL!);
  const owner = await context.newPage();
  await owner.goto("/synthetic-auth-lock-owner");
  await owner.evaluate(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: storageKey, session: testSession(),
  });
  await holdAuthLock(owner);
  const lifecycle = await context.newCDPSession(owner);
  await page.bringToFront();
  await lifecycle.send("Page.setWebLifecycleState", { state: "frozen" });

  await page.goto(connectUrl);
  await waitForQueuedAuthLock(page);
  await expect(page.getByRole("status").filter({ hasText: "Your session is taking longer" })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole("heading", { name: "Connect AudioFilms?" })).toHaveCount(0);
  await expect(page.getByLabel("Email address")).toHaveCount(0);
  expect(authRequests).toEqual([]);
  expect(approvals).toEqual([]);

  await lifecycle.send("Page.setWebLifecycleState", { state: "active" });
  await owner.evaluate(() => window.dispatchEvent(new Event("release-test-auth-lock")));
  await expect(page.getByRole("heading", { name: "Connect AudioFilms?" })).toBeVisible();
  await expect(page.getByText(account.email)).toBeVisible();
  expect(authRequests).toEqual([]);
  expect(approvals).toEqual([]);

  // Contention can also start after the consent UI has already rendered.
  await holdAuthLock(owner);
  const consent = page.getByRole("button", { name: "Connect AudioFilms", exact: true });
  await consent.click();
  await waitForQueuedAuthLock(page);
  await expect(page.getByRole("alert").filter({ hasText: "Could not complete the connection request." })).toBeVisible({ timeout: 12_000 });
  await owner.evaluate(() => window.dispatchEvent(new Event("release-test-auth-lock")));
  await expect.poll(() => page.evaluate(async (name) => {
    const locks = await navigator.locks.query();
    return [...(locks.held ?? []), ...(locks.pending ?? [])].some((lock) => lock.name === name);
  }, lockName)).toBe(false);
  expect(approvals).toEqual([]);

  const accessToken = await owner.evaluate((key) => JSON.parse(localStorage.getItem(key)!).access_token, storageKey);
  await consent.click();
  await expect(page).toHaveURL(/\/synthetic-connect-complete$/);
  expect(approvals).toEqual([{
    bearer: `Bearer ${accessToken}`,
    body: {
      clientId: "audiofilms_server", redirectUri, scope: "platform:read",
      state: "synthetic-oauth-state", codeChallenge: "a".repeat(43), codeChallengeMethod: "S256",
    },
  }]);
  expect(authRequests).toEqual([]);
});

test("Connect requires new consent if the account changes during the session check", async ({ context, page, baseURL }) => {
  const { approvals } = await setup(context, baseURL!);
  const owner = await context.newPage();
  await owner.goto("/synthetic-auth-lock-owner");
  await owner.evaluate(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: storageKey, session: testSession(),
  });
  await page.goto(connectUrl);
  await expect(page.getByText(account.email)).toBeVisible();

  await holdAuthLock(owner);
  await page.getByRole("button", { name: "Connect AudioFilms", exact: true }).click();
  await waitForQueuedAuthLock(page);
  const replacement = { id: "replacement-account", email: "replacement@example.test" };
  await owner.evaluate(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: storageKey, session: testSession(replacement),
  });
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).user.id, storageKey))
    .toBe(replacement.id);
  await owner.evaluate(() => window.dispatchEvent(new Event("release-test-auth-lock")));

  await expect(page.getByText(replacement.email)).toBeVisible();
  expect(approvals).toEqual([]);
});

test("two Connect tabs share one refresh of an expired session", async ({ context, page, baseURL }) => {
  const { authRequests, approvals } = await setup(context, baseURL!);
  const second = await context.newPage();
  await second.goto("/synthetic-auth-lock-owner");
  await second.evaluate(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: storageKey, session: { ...testSession(), expires_at: 1 },
  });

  await Promise.all([page.goto(connectUrl), second.goto(connectUrl)]);
  for (const tab of [page, second]) {
    await expect(tab.getByRole("heading", { name: "Connect AudioFilms?" })).toBeVisible();
    await expect(tab.getByText(account.email)).toBeVisible();
  }
  expect(authRequests).toEqual(["/auth/v1/token?grant_type=refresh_token"]);
  expect(approvals).toEqual([]);
});

test("a delayed PKCE callback uses its code once and returns to Connect consent", async ({ context, page, baseURL }) => {
  const { authRequests, approvals } = await setup(context, baseURL!);
  const owner = await context.newPage();
  await owner.goto("/synthetic-auth-lock-owner");
  await holdAuthLock(owner);
  await page.goto("/synthetic-auth-lock-owner");
  await page.evaluate(({ key, connectUrl }) => {
    localStorage.setItem(key + "-code-verifier", JSON.stringify("synthetic-verifier"));
    sessionStorage.setItem("connect.login.resume", JSON.stringify({
      query: connectUrl, expiresAt: Date.now() + 60_000,
    }));
  }, { key: storageKey, connectUrl });

  await page.goto("/auth/callback?code=synthetic-code");
  await waitForQueuedAuthLock(page);
  await expect(page.getByRole("status").filter({ hasText: "Your session is taking longer" })).toBeVisible({ timeout: 12_000 });
  expect(authRequests).toEqual([]);

  await owner.evaluate(() => window.dispatchEvent(new Event("release-test-auth-lock")));
  await expect(page).toHaveURL(/\/connect\/authorize\?/);
  expect(new URL(page.url()).searchParams.get("state")).toBe("synthetic-oauth-state");
  await expect(page.getByRole("heading", { name: "Connect AudioFilms?" })).toBeVisible();
  expect(authRequests).toEqual(["/auth/v1/token?grant_type=pkce"]);
  expect(approvals).toEqual([]);
});

for (const flow of ["ordinary", "guest home", "connect"] as const) {
  test(`email code sign-in still works in the ${flow} flow`, async ({ context, page, baseURL }) => {
    const { authRequests, approvals } = await setup(context, baseURL!);
    if (flow !== "connect") {
      const owner = await context.newPage();
      await owner.goto("/synthetic-auth-lock-owner");
      await holdAuthLock(owner);
      // The home page checks the starter before showing the signed-out screen.
      await page.route("**/api/guest/dilum-nl-starter*", route => flow === "ordinary"
        ? route.fulfill({ status: 401, json: { error: "login_required" } })
        : route.fulfill({ json: {
            slug: "dilum-nl-starter", title: "Dilum 100 NL", count: 389, language: "nl",
            level: "A1", started: 0, completed: 0, startedToday: 0, collections: [],
            card: { id: "word-1", word: "appel", definition: "fruit", example: null },
          } }));
      await page.goto("/");
      await waitForQueuedAuthLock(page);
      await expect(page.getByRole("status").filter({ hasText: "Your session is taking longer" })).toBeVisible({ timeout: 12_000 });
      await owner.evaluate(() => window.dispatchEvent(new Event("release-test-auth-lock")));
      if (flow === "guest home") {
        await page.getByRole("button", { name: "Sign in to 2000nl" }).click();
      }
    } else {
      await page.goto(connectUrl);
    }
    await page.getByLabel("Email address").fill(account.email);
    await page.getByRole("button", { name: "Send Login Code" }).click();
    await page.getByLabel("Enter your code").fill("12345678");
    await page.getByRole("button", { name: "Verify Code" }).click();
    if (flow !== "connect") {
      await expect(page.getByRole("heading", { name: "Your access request is awaiting approval" })).toBeVisible();
    } else {
      await expect(page.getByRole("heading", { name: "Connect AudioFilms?" })).toBeVisible();
      await expect(page.getByText(account.email)).toBeVisible();
    }
    expect(authRequests).toEqual([
      `/auth/v1/otp?${new URLSearchParams({ redirect_to: new URL("/auth/callback", baseURL).href })}`,
      "/auth/v1/verify",
    ]);
    expect(approvals).toEqual([]);
  });
}
