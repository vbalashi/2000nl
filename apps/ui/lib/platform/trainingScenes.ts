import { open } from "node:fs/promises";
import type { IllustrationScene } from "../../../../packages/shared/types/platformV2";
import type { DictionaryLookupPayload } from "./lookupService";

type Manifest = {
  dictionarySlug: string;
  bindings: Record<string, unknown>;
  // Only an explicit dictionary + sense pair may reuse a primary scene.
  aliases?: Record<string, Record<string, string>>;
};

export const TRAINING_SCENE_ASSET = /^[a-f0-9]{64}\.(webp|jpg|png)$/;
const SCENE_PATH_PREFIX = "/card-scenes/";

let cache: { path: string; version: string; data: Promise<Manifest | null> } | undefined;

export function sceneBinding(entry: DictionaryLookupPayload, manifest: Manifest): IllustrationScene | undefined {
  const slug = entry.dictionary?.slug ?? entry.dictionary_slug;
  if (!slug ||
      (entry.dictionary && entry.dictionary.id !== entry.dictionary_id) ||
      (entry.dictionary_slug && entry.dictionary_slug !== slug)) return;
  const raw = entry.raw as { _source?: { source_entry_key?: unknown } } | undefined;
  const key = raw?._source?.source_entry_key;
  if (typeof key !== "string" || !key) return;
  let target = key;
  if (slug !== manifest.dictionarySlug) {
    const aliases = manifest.aliases;
    if (!aliases || typeof aliases !== "object" || Array.isArray(aliases) || !Object.hasOwn(aliases, slug)) return;
    const links = aliases[slug];
    if (!links || typeof links !== "object" || Array.isArray(links) || !Object.hasOwn(links, key)) return;
    target = links[key];
  }
  if (typeof target !== "string" || !target || !manifest.bindings || !Object.hasOwn(manifest.bindings, target)) return;
  return publishedScene(manifest.bindings[target]);
}

function publishedScene(value: unknown): IllustrationScene | undefined {
  const record = value as Partial<IllustrationScene> | null;
  if (!record || typeof record.src !== "string" || !record.src.startsWith(SCENE_PATH_PREFIX) ||
      !TRAINING_SCENE_ASSET.test(record.src.slice(SCENE_PATH_PREFIX.length))) return;
  const { src, provider, status, credit, source, license, changes } = record;
  if (status !== "accept" && status !== "context") return;
  if (provider === "owned") return { src, provider, status };
  if (provider !== "word-atlas" || credit !== "Word Atlas contributors" ||
      typeof source !== "string" || !/^https:\/\/[^\s]+$/.test(source) ||
      license !== "https://creativecommons.org/licenses/by/4.0/" ||
      typeof changes !== "string" || !changes.trim()) return;
  return { src, provider, status, credit, source, license, changes };
}

// Aliases only reuse an already published image. Neither aliases nor other
// files placed alongside a manifest may add a public asset.
const publishedAssets = new WeakMap<Manifest, Set<string>>();

export async function isPublishedTrainingScene(asset: string) {
  const manifest = await readTrainingScenes();
  if (!manifest) return false;
  let paths = publishedAssets.get(manifest);
  if (!paths) {
    paths = new Set<string>();
    for (const binding of Object.values(manifest.bindings)) {
      const scene = publishedScene(binding);
      if (scene) paths.add(scene.src);
    }
    publishedAssets.set(manifest, paths);
  }
  return paths.has(SCENE_PATH_PREFIX + asset);
}

export async function readTrainingScenes(): Promise<Manifest | null> {
  const path = process.env.TRAINING_SCENES_MANIFEST;
  if (!path) return null;
  try {
    // Open first so the stat and read refer to the same snapshot during a rename.
    const file = await open(path, "r");
    try {
      const stat = await file.stat({ bigint: true });
      if (!stat.isFile()) return null;
      const version = [stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(":");
      if (cache?.path !== path || cache.version !== version) {
        const data = file.readFile("utf8").then(text => {
          const value = JSON.parse(text);
          if (!value || typeof value.dictionarySlug !== "string" ||
              !value.bindings || typeof value.bindings !== "object" || Array.isArray(value.bindings)) {
            return null;
          }
          return value as Manifest;
        }).catch(() => null);
        cache = { path, version, data };
      }
      return await cache.data;
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}
