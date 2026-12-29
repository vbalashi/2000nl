import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage as setup } from "../support/trainingAttributionHarness";

const options = { devTestLogin: false, visualProfile: "answer" as const, settingsOverrides: { preferences: {onboardingLanguage: "en"} } };

test("@pilot a fresh window can resume a closed training but cannot take over a live one", async ({page, context}) => {
  await setup(page, 0, options);
  await page.getByRole("button", {name: "Start training", exact:true}).click();
  await expect(page.getByTestId("training-sense-card-v2")).toBeVisible();

  const other = await context.newPage();
  await setup(other, 0, options);
  await expect(other.getByRole("button", {name:"Start training", exact:true})).toBeEnabled();
  await expect(other.getByRole("button", {name:"Continue training"})).toHaveCount(0);
  await other.close();
  await page.close();

  const fresh = await context.newPage();
  const {requests} = await setup(fresh, 0, options);
  const resume = fresh.getByRole("button", {name:"Continue training"});
  await expect(resume).toBeEnabled();
  expect(requests.currentCards.acknowledgements).toHaveLength(0);
  await resume.click();
  await expect(fresh.getByTestId("training-sense-card-v2")).toBeVisible();
  expect(requests.sessionStarts).toHaveLength(0);
  expect(requests.progressActions).toHaveLength(0);
});

test("@pilot closing the install tip keeps the instructions in settings", async ({browser, baseURL}) => {
  const context = await browser.newContext({baseURL, viewport: {width: 390, height: 844},
    userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"});
  try {
    const page = await context.newPage();
    await setup(page, 0, options);
    const tip = page.getByRole("complementary", {name: "Install 2000nl"});
    await tip.locator("summary").click({timeout:10000});
    await expect(tip.getByText(/You may need to sign in again/)).toBeVisible();
    await tip.getByRole("button", {name: "Hide installation tip"}).click();
    await page.reload();
    await expect(page.getByRole("button", {name: "Start training", exact:true})).toBeVisible();
    await expect(tip).toHaveCount(0);
    await page.goto("/?destination=settings");
    await page.getByRole("button", {name:"About the app"}).click({timeout:10000});
    await expect(page.getByText(/You may need to sign in again/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await context.close(); }
});

test("@pilot local cleanup waits for pending changes and keeps another account's records", async ({page}) => {
  const userId = "40710000-0000-4000-8000-000000000001";
  const chat = "2000nl.last-search-chat.v1." + userId;
  const journal = "2000nl.pending-label-create.v1." + userId + ".root";
  await page.setViewportSize({width: 390, height: 844});
  await setup(page, 0, {...options, userId});
  await page.route("**/auth/v1/logout**", route => route.fulfill({status:204}));
  await page.route("**/api/guest/session/restart", route => route.fulfill({status:204}));
  await page.goto("/?destination=settings");
  await page.getByRole("button", {name: "Account", exact:true}).click({timeout:10000});
  await page.evaluate(({chat,journal}) => {
    localStorage.setItem(chat, "mine");
    localStorage.setItem(chat+"2", "keep");
    sessionStorage.setItem(journal, "pending");
  }, {chat,journal});
  await page.getByRole("button", {name:"Remove my data from this device"}).click();
  const confirm = page.getByRole("button", {name:"Remove and sign out"});
  await confirm.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Finish saving");
  expect(await page.evaluate(key => localStorage.getItem(key), chat)).toBe("mine");
  await page.evaluate(key => sessionStorage.removeItem(key), journal);
  // Sign-out replaces the settings document. Check storage in the new page.
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    confirm.click(),
  ]);
  await expect(page).toHaveURL("/");
  expect(await page.evaluate(key =>
    [localStorage.getItem(key),localStorage.getItem(key+"2")], chat)).toEqual([null, "keep"]);
});

test("@pilot the connection warning clears after reconnect and respects the top inset", async ({page, context, browserName}) => {
  await page.setViewportSize({width: 393, height: 852});
  await setup(page, 0, options);
  await expect(page.getByRole("button", {name: "Start training", exact: true})).toBeVisible();
  if (browserName === "chromium") {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", {insets: {top: 59}});
  }
  const warning = page.getByRole("status").filter({hasText: /you're offline/i});
  try {
    await context.setOffline(true);
    await expect(warning).toBeVisible();
    if (browserName === "chromium") {
      expect(await warning.evaluate(node => parseFloat(getComputedStyle(node).paddingTop))).toBeGreaterThan(59);
    }
  } finally {
    await context.setOffline(false);
  }
  await expect(warning).toHaveCount(0);
});
