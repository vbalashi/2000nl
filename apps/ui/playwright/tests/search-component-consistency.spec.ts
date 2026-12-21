import { test, expect } from "@playwright/test";

test.use({ hasTouch: true });
for (const width of [412, 819]) for (const mode of ["light", "dark"] as const) {
  test(`Library and Training search match ${width}px ${mode} on touch`, async ({ page }) => {
    await page.setViewportSize({ width, height: 915 });
    await page.goto("/dev/search-comparison-preview");
    await page.getByRole("button", { name: mode === "light" ? "Light" : "Dark", exact: true }).click();
    await page.getByTestId("training").getByRole("button", { name: "Search trainings" }).click();
    const inputs = [page.getByLabel("Reference search"), page.getByLabel("Search topics and collections"), page.getByRole("searchbox", { name: "Search trainings" })];
    await expect(inputs[2]).toBeVisible();
    const style = async (input: typeof inputs[number]) => input.evaluate(el => {
      const field = el.parentElement!;
      const css = (e: Element, pseudo?: string) => {
        const s = getComputedStyle(e, pseudo);
        return [s.fontFamily, s.fontSize, s.lineHeight, s.color, s.backgroundColor, s.borderColor, s.borderWidth, s.borderRadius, s.padding, s.boxShadow];
      };
      return { field: css(field), input: css(el), placeholder: css(el, "::placeholder"), height: field.getBoundingClientRect().height, icon: field.querySelector("svg")?.getAttribute("width") };
    });
    // Compare each focus state separately; initial automatic focus is intentional.
    for (const focused of [false, true]) {
      const styles = [];
      for (const input of inputs) {
        if (focused) await input.focus(); else await input.blur();
        styles.push(await style(input));
      }
      expect(styles[1]).toEqual(styles[0]);
      expect(styles[2]).toEqual(styles[0]);
    }
    await inputs[2].fill("demo");
    await page.getByTestId("training").getByRole("button", { name: /clear/i }).click();
    await expect(inputs[2]).toBeEmpty();
    await expect(inputs[2]).toBeFocused();
    await inputs[2].press("Escape");
    await expect(page.getByTestId("training").getByRole("button", { name: "Search trainings" })).toBeFocused();
  });
}
