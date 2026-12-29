import { expect, test } from "@playwright/test";

const starter = "dilum-nl-starter";
const market = "dilum-nl-supermarkt";
const titles = { [starter]: "Dilum 100 NL", [market]: "In de supermarkt" };

test.use({ locale: "en-US", viewport: { width: 375, height: 740 } });

for (const first of [starter, market] as const) {
  test(`new guest starts with ${first} and sees the introduction once`, async ({ page }) => {
    for (const slug of [starter, market] as const) {
      await page.route(`**/api/guest/${slug}*`, route => route.fulfill({ json: {
        slug, title: titles[slug], count: 39, language: "nl", level: "A1", started: 0,
        completed: 0, startedToday: 0, collections: [],
        card: { id: "word-1", word: "appel", definition: "fruit", example: null },
      }}));
    }
    const url = (slug: string) => slug === starter ? "/" : "/collections/" + slug;
    await page.goto(url(first));
    await expect(page.getByRole("heading", { name: titles[first] })).toBeVisible();
    const intro = page.getByRole("complementary", { name: "Try the cards" });
    await expect(intro).toBeVisible();
    await expect(page.getByRole("button", { name: "Start training" })).toBeInViewport();
    await intro.getByRole("button").click();
    await expect(intro).toHaveCount(0);
    const second = first === starter ? market : starter;
    await page.goto(url(second));
    await expect(page.getByRole("heading", { name: titles[second] })).toBeVisible();
    await expect(intro).toHaveCount(0);
    await page.getByRole("button", { name: "Start training" }).click();
    await expect(page.getByTestId("training-sense-card-stage")).toBeVisible();
  });
}
