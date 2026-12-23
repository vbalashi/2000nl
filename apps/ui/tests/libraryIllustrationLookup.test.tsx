import React from "react";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { performPlatformV2Lookup } from "@/lib/platform/platformV2LookupService";
import { buildLibrarySenseCardGroupModel } from "@/components/training/library-v2/librarySenseCardModel";
import { LibrarySenseCardGroup } from "@/components/training/library-v2/LibrarySenseCardGroup";

let dir: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

const scene = (letter: string) => ({ src: `/card-scenes/${letter.repeat(64)}.webp`, provider: "owned", status: "accept" });
function entry(i: number, slug = "demo") {
  const id = `entry-${i}`;
  return {
    id, dictionary_id: "dictionary", language_code: "nl", headword: "bank", meaning_id: i,
    raw: { _source: { source_entry_key: `sense-${i}` }, meanings: [{ definition: `Definition ${i}` }] },
    dictionary: { id: "dictionary", language_code: "nl", slug, name: "Demo", kind: "curated", visibility: "system", schema_key: "nl-example-v2", schema_version: 1 },
    platform_v2_identity: { entryId: id, headwordGroupId: "article", meaningOrdinal: i, reportContentRevision: null,
      contentNodeBindings: [{ contentNodeId: `definition-${i}`, sourcePath: "raw.meanings[0].definition", kind: "definition", parentContentNodeId: null, sourceTextFingerprint: `fingerprint-${i}` }] },
  };
}
async function setup() {
  dir = await mkdtemp(join(tmpdir(), "library-scenes-"));
  const path = join(dir, "manifest.json");
  await writeFile(path, JSON.stringify({ dictionarySlug: "demo", bindings: {
    "sense-1": scene("a"), "sense-2": scene("b"), "sense-3": scene("c"), "sense-4": scene("d"),
  } }));
  vi.stubEnv("TRAINING_SCENES_MANIFEST", path);
  const items = [entry(1), entry(2), entry(3, "other"), entry(4)];
  // A cross-reference must not inherit a scene even when a binding exists.
  items[3].raw = { _source: { source_entry_key: "sense-4" }, cross_reference: "other", meanings: [] } as typeof items[3]["raw"];
  const rpc = vi.fn(async (name: string) => {
    if (["read_platform_v2_library_group", "read_platform_v2_library_groups", "read_platform_v2_training_group"].includes(name))
      return { data: { items, page: { selectedTierComplete: true, nextGroupCursor: null } }, error: null };
    return { data: [], error: null };
  });
  const query: any = { select: () => query, eq: () => query, in: () => query,
    then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve) };
  const supabase = { rpc, from: () => query };
  const context: any = { kind: "authenticated", auth: { user: { id: "reader" }, principal: { userId: "reader", authKind: "first_party", scopes: new Set(["platform:read"]) }, supabase }, service: { supabase } };
  return { context, rpc, items };
}
const request = { entryId: "entry-1", contentLanguageCode: "nl", translationTargetLanguageCode: null,
  cardTypeId: "word-to-definition", intent: "dictionary-lookup" as const };

test("full article delivers and displays the scene for each matching expanded meaning", async () => {
  const { context } = await setup();
  const result = await performPlatformV2Lookup(context, request);
  expect(result.status).toBe(200);
  const group = (result.payload as any).groups[0];
  expect(group.entries.find((e: any) => e.entryId === "entry-1").illustration).toEqual(scene("a"));
  expect(group.entries.find((e: any) => e.entryId === "entry-2").illustration).toEqual(scene("b"));
  expect(group.entries.find((e: any) => e.entryId === "entry-3")).not.toHaveProperty("illustration");
  expect(group.entries.find((e: any) => e.kind === "cross-reference")).not.toHaveProperty("illustration");
  render(<LibrarySenseCardGroup model={buildLibrarySenseCardGroupModel(group, "en")}
    interfaceLanguage="en" onAction={vi.fn()} />);
  const card = screen.getByTestId("library-sense-card-entry-2");
  fireEvent.click(within(card).getByRole("button", { name: "Expand meaning" }));
  expect(card.querySelector(`img[src="${scene("b").src}"]`)).not.toBeNull();
  expect(card.querySelector(`img[src="${scene("a").src}"]`)).toBeNull();
});

test("batch article reads include scenes, while training stays limited to the requested entry", async () => {
  const { context } = await setup();
  const batch = await performPlatformV2Lookup({ ...context, libraryArticleEntryIds: ["entry-1"] }, { ...request, entryId: undefined, query: "" });
  expect(batch.status).toBe(200);
  expect((batch.payload as any).groups[0].entries.find((e: any) => e.entryId === "entry-2").illustration).toEqual(scene("b"));
  const training = await performPlatformV2Lookup(context, { ...request, intent: "training-review" });
  expect(training.status).toBe(200);
  const entries = (training.payload as any).groups[0].entries;
  expect(entries.find((e: any) => e.entryId === "entry-1").illustration).toEqual(scene("a"));
  expect(entries.find((e: any) => e.entryId === "entry-2")).not.toHaveProperty("illustration");
});

test("an access denial never returns an illustration", async () => {
  const { context, rpc } = await setup();
  rpc.mockResolvedValueOnce({ data: { error: "entry_not_accessible" } as any, error: null });
  const result = await performPlatformV2Lookup(context, request);
  expect(result.status).toBe(404);
  expect(JSON.stringify(result.payload)).not.toContain("illustration");
});

test("connected clients and missing scene manifests retain the text-only article", async () => {
  const { context } = await setup();
  const connected = { ...context, auth: { ...context.auth, principal: { ...context.auth.principal, authKind: "connected_client" } } };
  const outside = await performPlatformV2Lookup(connected, request);
  expect(outside.status).toBe(200);
  expect(JSON.stringify(outside.payload)).not.toContain("illustration");
  vi.stubEnv("TRAINING_SCENES_MANIFEST", join(dir!, "missing.json"));
  const missing = await performPlatformV2Lookup(context, request);
  expect(missing.status).toBe(200);
  expect(JSON.stringify(missing.payload)).not.toContain("illustration");
});

test("linked dictionaries reuse only the explicitly selected scene in review and library", async () => {
  const { context } = await setup();
  await writeFile(join(dir!, "manifest.json"), JSON.stringify({
    dictionarySlug: "primary",
    bindings: { first: scene("a"), second: scene("b") },
    aliases: { demo: { "sense-1": "first", "sense-2": "second", "sense-3": "first" } },
  }));
  const training = await performPlatformV2Lookup(context, { ...request, intent: "training-review" });
  const entries = (training.payload as any).groups[0].entries;
  expect(entries.find((e: any) => e.entryId === "entry-1").illustration).toEqual(scene("a"));
  expect(entries.find((e: any) => e.entryId === "entry-2")).not.toHaveProperty("illustration");
  const article = await performPlatformV2Lookup(context, request);
  const group = (article.payload as any).groups[0];
  expect(group.entries.find((e: any) => e.entryId === "entry-3")).not.toHaveProperty("illustration");
  render(<LibrarySenseCardGroup model={buildLibrarySenseCardGroupModel(group, "en")}
    interfaceLanguage="en" onAction={vi.fn()} />);
  const card = screen.getByTestId("library-sense-card-entry-2");
  fireEvent.click(within(card).getByRole("button", { name: "Expand meaning" }));
  expect(card.querySelector("img")?.getAttribute("src")).toBe(scene("b").src);
});
