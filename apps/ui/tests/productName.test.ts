// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// The runtime bootstrap IDs are protocol names. Only check standalone product names.
function incorrectNames(text: string) {
  return [...text.matchAll(/(?<![A-Za-z0-9_])2000[ \u00a0-]*[nн][lл](?![A-Za-z0-9_])/giu)]
    .filter(match => match[0] !== "2000nl");
}

test("product names are one word with lowercase Latin letters", () => {
  expect(incorrectNames("2000nl Connect · app.2000nl.app")).toHaveLength(0);
  expect(incorrectNames("2000nl".toUpperCase())).toHaveLength(1);
  expect(incorrectNames("2000 nl")).toHaveLength(1);
  expect(incorrectNames("__" + "2000nl".toUpperCase() + "_RUNTIME_CONFIG__")).toHaveLength(0);
});

test("app copy, install metadata and contributor docs follow the 2000nl design guide", () => {
  const files = ["public/manifest.json", "../../README.md", "../../CONTRIBUTING.md"];
  for (const dir of ["app", "components", "lib", "locales", "../../docs"]) {
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (/\.(?:tsx?|json|md|html)$/.test(file)) files.push(join(dir, file));
    }
  }
  const violations = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const match of incorrectNames(source)) {
      violations.push(`${file}:${source.slice(0, match.index).split("\n").length} — use 2000nl`);
    }
  }
  expect(violations).toEqual([]);
});
