import {expect, test, type Page} from "@playwright/test";

test.use({viewport: {width:390, height:844}, hasTouch:true, isMobile:true});

async function visit(page: Page) {
  const collections = ["market", "garden"].map(slug => ({
    slug, title:slug, language:"nl", level:"A1", count:72, started:36, gamesAvailable:true,
  }));
  const words = Array.from({length:72}, (_, i) => ({
    word:"woord " + (i + 1), definition:"uitleg " + (i + 1), example:null, started:i % 2 === 0,
  }));
  const writes:string[] = [];
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", {value:true, configurable:true}));
  await page.route("**/api/health**", route => route.fulfill({json:{status:"ok", checks:{}}}));
  await page.route("**/api/guest/**", route => {
    const {pathname} = new URL(route.request().url());
    if (route.request().method() !== "GET") writes.push(pathname);
    if (pathname.endsWith("/library")) return route.fulfill({json:{collections, words}});
    if (pathname.endsWith("/games")) return route.fulfill({json:{
      completed:0, allowance:null, choices:["markt", "winkel", "plein"],
      questions:[{id:"game-1", word:"markt", definition:"Een plek om te kopen."}],
    }});
    return route.fulfill({json:{
      ...collections.find(item => item.slug === pathname.split("/")[3]), collections,
      completed:0, startedToday:0, card:{...words[1], id:"item-1"},
    }});
  });
  await page.goto("/collections/market");
  const button = (name:string | RegExp) => page.getByRole("button", {name, exact:typeof name === "string"})
    .filter({visible:true}).first();
  return {button, writes};
}

async function swipe(page:Page) {
  const session = await page.context().newCDPSession(page);
  for (let i=0; i<8; i++) {
    await session.send("Input.dispatchTouchEvent", {type:i ? "touchMove" : "touchStart", touchPoints:[{x:4+20*i, y:405}]});
  }
  await session.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  await session.detach();
}

test("@pilot guest Library retains its filter, search, scroll and opener after games and sign-in", async ({page}) => {
  const {button, writes} = await visit(page);
  await button("Library").tap();
  const learning = button("Learning");
  await learning.tap();
  const search = page.getByRole("textbox").filter({visible:true}).first();
  await search.fill("uitleg");
  await search.blur();
  const row = button(/woord 53\b/);
  await row.scrollIntoViewIfNeeded();
  const top = () => row.evaluate(el => el.getBoundingClientRect().top);
  const position = await top();
  for (const target of ["Games", "Sign in and save"]) {
    const opener = button(target);
    await opener.tap();
    if (target === "Games") {
      await expect(page.getByTestId("games-session")).toBeVisible();
      await page.goBack();
    } else {
      await button("Back · Library").tap();
    }
    await expect(search).toHaveValue("uitleg");
    await expect(learning).toHaveAttribute("aria-pressed", "true");
    await expect(opener).toBeFocused();
    expect(await top()).toBeCloseTo(position, 0);
  }
  await page.goBack();
  await expect(button("Start training")).toBeVisible();
  expect(writes).toEqual([]);
});

test("@pilot guest browser Back restores focus after refresh unless search has resumed", async ({page}) => {
  const {button, writes} = await visit(page);
  await button("Library").tap();
  const search = page.getByRole("textbox").filter({visible:true}).first();
  const opener = button("Progress");
  await search.fill("uitleg");
  for (const resumeSearch of [false, true]) {
    await opener.tap();
    await expect(button("Back · Library")).toBeVisible();
    let release!: () => void;
    const refresh = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/guest/market?catalog=1", async route => {
      await refresh;
      await route.fallback();
    }, {times:1});
    await page.goBack();
    const updated = page.waitForResponse("**/api/guest/market/library");
    try {
      await expect(opener).toBeDisabled();
      if (resumeSearch) await search.fill("uitleg 53");
    } finally {
      release();
    }
    await updated;
    await expect(opener).toBeEnabled();
    await expect(resumeSearch ? search : opener).toBeFocused();
    await expect(search).toHaveValue(resumeSearch ? "uitleg 53" : "uitleg");
  }
  expect(writes).toEqual([]);
});

test("@pilot standalone swipe returns to the previous guest collection", async ({page, browserName}) => {
  test.skip(browserName !== "chromium", "CDP delivers browser touch events in the standalone shell.");
  const {button, writes} = await visit(page);
  // Each cross-document navigation hydrates a new overview before loading the guest catalog.
  // Its main heading distinguishes the active collection from the other collection's button.
  const expectCollection = (name:string) =>
    expect(page.getByRole("heading", {name, exact:true, level:2})).toBeVisible({timeout:15_000});
  await button("garden").tap();
  await expect(page).toHaveURL(/\/collections\/garden$/);
  await expectCollection("garden");
  await expect(button("market")).toBeVisible();
  await swipe(page);
  await expect(page).toHaveURL(/\/collections\/market$/);
  await expectCollection("market");
  await expect(button("garden")).toBeVisible();
  expect(writes).toEqual([]);
});

test("@pilot guest Library preserves the selected desktop meaning until the publication withdraws it", async ({page}) => {
  await page.setViewportSize({width:1280, height:900});
  const {button, writes} = await visit(page);
  await button("Library").click();
  const row = button(/woord 53\b/);
  await row.click();
  const detail = page.getByRole("complementary", {name:"woord 53"});
  await expect(detail).toBeVisible();
  await button("Games").click();
  await button("Close session").click();
  await expect(detail).toBeVisible();
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await row.click();
  await expect(detail).toBeVisible();
  await button("Sign in and save").click();
  await page.route("**/api/guest/market/library", route => route.fulfill({json:{
    collections:[{slug:"market", title:"market", language:"nl", level:"A1", count:1, started:1, gamesAvailable:true}],
    words:[{word:"ander", definition:"uitleg", example:null, started:true}],
  }}));
  await page.goBack();
  await expect(button(/ander/)).toBeVisible();
  await expect(detail).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await page.goBack();
  await expect(button("Start training")).toBeVisible();
  expect(writes).toEqual([]);
});
