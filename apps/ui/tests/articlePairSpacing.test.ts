// @vitest-environment node
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import bundledSpacing from "@/config/article-pair-spacing.json";
import { readArticlePairSpacing } from "@/lib/runtime/articlePairSpacing";

test("the bundled JSON declares exactly two valid article spacing values", () => {
  expect(Object.keys(bundledSpacing).sort()).toEqual(["airy", "balanced"]);
  for (const value of Object.values(bundledSpacing)) {
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(16);
  }
});

test("the optional file replaces both bundled spacing values atomically", async () => {
  const directory = await mkdtemp(join(tmpdir(), "article-pair-spacing-"));
  const file = join(directory, "active.json");
  const publish = async (json: string) => {
    const pending = join(directory, "pending.json");
    await writeFile(pending, json);
    await rename(pending, file);
  };

  try {
    expect(await readArticlePairSpacing("")).toEqual(bundledSpacing);
    expect(await readArticlePairSpacing(file)).toEqual(bundledSpacing);
    expect(await readArticlePairSpacing(directory)).toEqual(bundledSpacing);

    await publish('{"balanced":0,"airy":16}');
    const first = await readArticlePairSpacing(file);
    expect(first).toEqual({ balanced: 0, airy: 16 });
    await publish('{"balanced":8,"airy":3}');
    expect(await readArticlePairSpacing(file)).toEqual({ balanced: 8, airy: 3 });
    expect(first).toEqual({ balanced: 0, airy: 16 });

    for (const invalid of [
      "{",
      "null",
      '{"airy":8}',
      '{"balanced":4}',
      '{"balanced":-1,"airy":8}',
      '{"balanced":4,"airy":17}',
      '{"balanced":4.5,"airy":8}',
      '{"balanced":"4","airy":8}',
      '{"balanced":4,"airy":true}',
      '{"balanced":4,"airy":8,"other":3}',
      '{"balanced":4,"airy":8}' + " ".repeat(1024),
    ]) {
      await publish(invalid);
      expect(await readArticlePairSpacing(file), invalid.trim()).toEqual(bundledSpacing);
    }

    await rm(file);
    expect(await readArticlePairSpacing(file)).toEqual(bundledSpacing);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
