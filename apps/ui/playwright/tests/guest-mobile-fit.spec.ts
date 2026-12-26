import { expect, test, type Page } from "@playwright/test";

const headword = "aansprakelijkheidsverzekering";
const collection = {
  slug: "gezondheid", title: "Gezondheid en gezondheidszorg", language: "nl",
  level: "A2", count: 120, started: 12, gamesAvailable: true,
};

async function openCollection(page: Page, word = headword) {
  await page.route("**/api/guest/gezondheid*", route => route.fulfill({ json: {
    ...collection, collections: [collection], completed: 12, startedToday: 12,
    card: { id: "word-1", word: "bank", definition: "Een zitplaats.", example: null },
  }}));
  await page.route("**/api/guest/gezondheid/library", route => route.fulfill({ json: {
    collections: [collection], words: [{ word, definition: "Een voorbeeld.", example: null, started: true }],
  }}));
  await page.route("**/api/guest/gezondheid/media?*", route => route.fulfill({json: {}}));
  await page.goto("/collections/gezondheid");
  await expect(page.getByRole("heading", { name: collection.title })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test.use({ viewport: { width: 320, height: 568 }, locale: "ru-RU", hasTouch: true });

test("guest progress leaves the arrow clear with a long title", async ({ page }) => {
  await openCollection(page);
  const glimpse = page.getByRole("button", { name: /Мои слова/ });
  for (const [width, height] of [[320,568],[360,800],[375,812],[390,844],[430,932]]) {
    await page.setViewportSize({ width, height });
    const { overlap, titleLines } = await glimpse.evaluate(element => {
      const gauge = element.querySelectorAll("strong")[1];
      const range = document.createRange();
      range.selectNodeContents(gauge);
      const arrow = element.querySelector("svg:last-child")!.getBoundingClientRect();
      const overlap = range.getBoundingClientRect().right - arrow.left;
      range.selectNodeContents(element.querySelector('[lang="nl"]')!);
      return { overlap, titleLines: range.getClientRects().length };
    });
    expect.soft(overlap, String(width)).toBeLessThanOrEqual(0);
    expect.soft(titleLines, String(width)).toBeLessThanOrEqual(2);
  }
});

test("guest details keep the whole headword legible on a phone", async ({ page }) => {
  await openCollection(page);
  await page.getByRole("button", { name: "Библиотека", exact: true }).tap();
  await page.getByRole("button", { name: new RegExp(headword) }).tap();
  const dialog = page.getByRole("dialog", { name: headword });
  const title = dialog.getByRole("heading", { name: headword });
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height: 700});
    await expect.poll(() => title.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth + 1 &&
        parseFloat(getComputedStyle(el).fontSize) >= 20;
    })).toBe(true);
  }
  await dialog.getByRole("button", {name: "Закрыть"}).tap();
  await expect(dialog).toHaveCount(0);
});

for (const phrase of ["op de kinderboerderij", "georganiseerd schoolbezoek"]) {
  test(`guest details wrap “${phrase}” only at spaces on a narrow phone`, async ({ page }) => {
    await openCollection(page, phrase);
    await page.getByRole("button", { name: "Библиотека", exact: true }).tap();
    await page.getByRole("button", { name: new RegExp(phrase) }).tap();
    const dialog = page.getByRole("dialog", { name: phrase });
    const title = dialog.getByRole("heading", { name: phrase });
    await expect(title).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const layout = await title.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = range.getClientRects().length;
      const text = el.firstChild!;
      const wholeWords = Array.from(text.textContent!.matchAll(/\S+/g)).every(match => {
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        return range.getClientRects().length === 1;
      });
      return {
        lines, wholeWords, fits: el.scrollWidth <= el.clientWidth + 1,
        size: parseFloat(getComputedStyle(el).fontSize),
      };
    });
    expect(layout).toMatchObject({ lines: 2, wholeWords: true, fits: true });
    expect(layout.size).toBeGreaterThanOrEqual(20);
    await dialog.getByRole("button", { name: "Закрыть" }).tap();
    await expect(dialog).toHaveCount(0);
  });
}

for (const [locale, start] of [["ru-RU", "Продолжить тренировку"], ["de-DE", "Weiterüben"]]) {
  test.describe(locale, () => {
    test.use({locale});
    test("guest language search and title fit the narrow dialog", async ({page}) => {
      await openCollection(page);
      await page.getByRole("button", { name: start, exact: true }).tap();
      const dialog = page.getByTestId("guest-translation-dialog");
      await dialog.getByRole("button", {name: /^(Русский|Deutsch)$/}).tap();
      const search = dialog.getByRole("searchbox");
      await expect(search).toBeVisible();
      const room = await search.evaluate(input => {
        const canvas = document.createElement("canvas").getContext("2d")!;
        canvas.font = getComputedStyle(input).font;
        return input.clientWidth - canvas.measureText((input as HTMLInputElement).placeholder).width;
      });
      expect.soft(room).toBeGreaterThanOrEqual(0);
      expect(await dialog.getByRole("heading").evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      })).toBe(1);
    });
  });
}

test.describe("RTL", () => {
  test.use({ locale: "ar-SA" });
  test("hovering over audio leaves the training prompt visible", async ({page}) => {
    await openCollection(page);
    await page.getByRole("button", {name: "متابعة التدريب", exact: true}).tap();
    await page.getByTestId("guest-translation-dialog").getByRole("button", {name:"إغلاق"}).tap();
    const audio = page.getByRole("button", {name: "تشغيل الصوت"});
    await audio.hover();
    const tooltip = audio.locator("..").getByRole("tooltip");
    await expect(tooltip).toHaveCSS("opacity", "1");
    const word = page.getByRole("heading", {name: "bank"});
    const tip = (await tooltip.boundingBox())!;
    const icon = (await audio.boundingBox())!;
    expect(tip.y + tip.height).toBeLessThanOrEqual((await word.boundingBox())!.y);
    expect(tip.x).toBeGreaterThanOrEqual(icon.x + icon.width);
  });
});
