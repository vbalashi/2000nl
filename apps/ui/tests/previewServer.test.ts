import { afterEach, expect, it, vi } from "vitest";
import { readPreview, readPreviews } from "@/lib/previewServer";

const read = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", () => ({ readFile: read, default: { readFile: read } }));
const first = {
  schema: 1, publication: "public", version: "v1", key: "demo", slug: "demo-preview",
  listId: "00000000-0000-4000-8000-000000000001", locale: "ru", language: "nl",
  title: "Test", subtitle: "Test", level: "A1", count: 3,
};
const second = {...first, listId: "00000000-0000-4000-8000-000000000002", key: "other", slug: "other", version: "v2"};
afterEach(() => vi.unstubAllEnvs());

it("accepts a single projection or a catalog and requires the matching release", async () => {
  vi.stubEnv("COLLECTION_CATALOG_FILE", "fixture");
  read.mockResolvedValueOnce(JSON.stringify(first)).mockResolvedValue(JSON.stringify([first, second]));
  expect(await readPreviews()).toEqual([first]);
  expect(await readPreview(second.slug, second.version)).toEqual(second);
  expect(await readPreview(second.slug, first.version)).toBeNull();
  expect(await readPreview(first.slug, null)).toBeNull();
});

it("rejects ambiguous or private catalog projections", async () => {
  vi.stubEnv("COLLECTION_CATALOG_FILE", "fixture");
  for (const invalid of [{key:first.key}, {slug:first.slug}, {listId:first.listId}, {key:"../other"}, {internal:true}, {cards:[]}, {publication:"private"}]) {
    read.mockResolvedValueOnce(JSON.stringify([first, {...second, ...invalid}]));
    expect(await readPreviews()).toEqual([]);
  }
});
