import { expect, test, vi } from "vitest";
import { sceneBinding } from "@/lib/platform/trainingScenes";

const entry = { id: "123", dictionary_slug: "sample", headword: "bank", raw: { _source: { source_entry_key: "sense-2" } } };
const scene = { src: "/card-scenes/" + "a".repeat(64) + ".webp", provider: "owned", status: "context" };
const manifest = {dictionarySlug: "sample", bindings: {"sense-2": scene}};

test("scenes require a matching source sense and dictionary", () => {
  expect(sceneBinding(entry, manifest)).toEqual(scene);
  expect(sceneBinding({...entry, dictionary_slug:"other"}, manifest)).toBeUndefined();
  expect(sceneBinding({...entry, raw:{_source:{source_entry_key:"sense-1"}}}, manifest)).toBeUndefined();
  expect(sceneBinding({...entry, raw:null}, manifest)).toBeUndefined();
});

test("omit uncertain, remote and uncredited images", () => {
  for (const change of [{status:"review"},{src:"https://example.org/a.png"},{provider:"word-atlas"},{provider:"unknown"}]) {
    expect(sceneBinding(entry, {...manifest,bindings:{"sense-2":{...scene,...change}}})).toBeUndefined();
  }
});

test("Word Atlas scenes preserve publication attribution", () => {
  const attributed = {
    ...scene,
    provider: "word-atlas",
    credit: "Word Atlas contributors",
    source: "https://example.test/atlas/1",
    license: "https://creativecommons.org/licenses/by/4.0/",
    changes: "Cropped to fit the training card",
  };
  expect(sceneBinding(entry, { ...manifest, bindings: { "sense-2": attributed } })).toEqual(attributed);
});

test("the scene route retries missing assets and caches published bytes", async () => {
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { GET } = await import("@/app/card-scenes/[asset]/route");
  const root = await mkdtemp(join(tmpdir(), "training-scene-route-"));
  vi.stubEnv("TRAINING_SCENES_MANIFEST", join(root, "manifest.json"));
  const file = scene.src.split("/").at(-1)!;
  const request = new Request("https://example.test" + scene.src);
  const get = (asset: string) => GET(request, { params: Promise.resolve({ asset }) });

  try {
    expect((await get(file)).headers.get("Cache-Control")).toBe("no-store");
    await writeFile(join(root, file), "image bytes");
    expect((await get(file)).status).toBe(404);
    await writeFile(join(root,"manifest.json"), JSON.stringify(manifest));
    const other = "b".repeat(64) + ".webp";
    await writeFile(join(root, other), "unpublished bytes");
    expect((await get(other)).status).toBe(404);
    expect((await get("manifest.json")).status).toBe(404);
    const result = await get(file);
    expect(result.status).toBe(200);
    expect(result.headers.get("Content-Type")).toBe("image/webp");
    expect(result.headers.get("Cache-Control")).toContain("immutable");
    expect(await result.text()).toBe("image bytes");
    expect((await get("../" + file)).status).toBe(404);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

test("scene aliases are explicit, scoped, one-hop and subject to normal asset checks", () => {
  const alternate = { ...entry, dictionary_slug: "secondary", raw: { _source: { source_entry_key: "alternate" } } };
  const linked = { ...manifest, aliases: { secondary: { alternate: "sense-2" } } };
  expect(sceneBinding(entry, linked)).toEqual(scene);
  expect(sceneBinding(alternate, linked)).toEqual(scene);
  expect(sceneBinding(alternate, manifest)).toBeUndefined();
  expect(sceneBinding({ ...alternate, dictionary_slug: "personal" }, linked)).toBeUndefined();
  expect(sceneBinding({ ...entry, dictionary_slug: "secondary" }, linked)).toBeUndefined();
  expect(sceneBinding(alternate, { ...linked, bindings: {} })).toBeUndefined();
  expect(sceneBinding(alternate, { ...linked, aliases: { secondary: { alternate: "other", other: "sense-2" } } })).toBeUndefined();
  expect(sceneBinding(alternate, { ...linked, bindings: { "sense-2": { ...scene, provider: "word-atlas" } } })).toBeUndefined();
  expect(sceneBinding(alternate, { ...linked, aliases: { secondary: Object.create({ alternate: "sense-2" }) } })).toBeUndefined();
});
