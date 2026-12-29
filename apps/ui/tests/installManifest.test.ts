// @vitest-environment node
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { expect, test } from "vitest";
import manifest from "../public/manifest.json";

test("the installed app has one root identity and opens in its own window", () => {
  expect(manifest).toMatchObject({
    id: "/", start_url: "/", scope: "/", display: "standalone",
    name: "2000nl", short_name: "2000nl",
  });
  const layout = readFileSync("app/layout.tsx", "utf8");
  expect(layout).toContain("/api/interface-manifest");
  expect(layout).not.toMatch(/userScalable:\s*false|maximumScale:\s*1\b/);
});

test("advertised icon sizes match the launcher and Apple assets", async () => {
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ purpose: "any", sizes: "192x192" }),
    expect.objectContaining({ purpose: "any", sizes: "512x512" }),
    expect.objectContaining({ purpose: "maskable" }),
  ]));
  for (const icon of manifest.icons) {
    const { width, height, format } = await sharp("public" + icon.src).metadata();
    expect(width + "x" + height).toBe(icon.sizes);
    expect("image/" + format).toBe(icon.type);
  }
  const layout = readFileSync("app/layout.tsx", "utf8");
  const apple = layout.match(/rel="apple-touch-icon"\s+href="([^"]+)"/)?.[1];
  expect(apple).toBeDefined();
  expect(await sharp("public" + apple).metadata()).toMatchObject({ width: 180, height: 180 });
});
