import { isPronunciationId, type PronunciationOption } from "./pronunciationOptions";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DictionaryLookupPayload } from "../platform/lookupService";

export const hash = (value: string | Buffer) => crypto.createHash("sha256").update(value).digest("hex");

type Manifest = {
  schema: "prepared-dictionary-audio-v1";
  dictionarySlug: string;
  bindings: Record<string, { assetPath: string; sha256: string; textSha256: string }>;
};
export type AudioBundle = { realRoot: string; manifest: Manifest; language?: string };
type Variant = { locale: string; directory: string; manifestSha256: string };
type Pack = { language: string; defaultLocale: string; variants: Map<string, Variant> };

function invalid(): never {
  throw new Error("invalid_audio_manifest");
}

function tag(value: unknown): string {
  if (typeof value !== "string") return invalid();
  try {
    return Intl.getCanonicalLocales(value)[0] || invalid();
  } catch {
    return invalid();
  }
}

function parseCatalog(raw: unknown) {
  if (!Array.isArray(raw)) return invalid();
  const catalog = new Map<string, Pack>();
  const directories = new Set<string>();
  for (const item of raw) {
    const slug = item?.dictionarySlug;
    if (typeof slug !== "string" || !slug.trim() || catalog.has(slug) || !Array.isArray(item.variants)) return invalid();
    const language = tag(item.language);
    const defaultLocale = tag(item.defaultLocale);
    const variants = new Map<string, Variant>();
    for (const variant of item.variants) {
      const locale = tag(variant?.locale);
      if (locale !== language && !locale.startsWith(language + "-")) return invalid();
      const suffix = variant.variant;
      if (suffix !== undefined && typeof suffix !== "string") return invalid();
      const id = suffix === undefined ? locale : locale + ":" + suffix;
      if (variants.has(id) || !isPronunciationId(id)) return invalid();
      const { directory, manifestSha256 } = variant;
      if (typeof directory !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(directory)
        || directories.has(directory) || typeof manifestSha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifestSha256)) return invalid();
      directories.add(directory);
      variants.set(id, { locale, directory, manifestSha256 });
    }
    if (!variants.has(defaultLocale)) return invalid();
    catalog.set(slug, { language, defaultLocale, variants });
  }
  return catalog;
}

async function readManifest(realRoot: string, expectedHash?: string) {
  const filename = path.join(realRoot, "manifest.json");
  if (await fs.realpath(filename) !== filename) throw new Error("invalid_audio_path");
  const bytes = await fs.readFile(filename);
  if (expectedHash && hash(bytes) !== expectedHash) throw new Error("corrupt_audio_manifest");
  return JSON.parse(bytes.toString("utf8"));
}

function bundle(realRoot: string, manifest: Manifest, language?: string): AudioBundle {
  if (manifest?.schema !== "prepared-dictionary-audio-v1" || typeof manifest.dictionarySlug !== "string"
    || !manifest.dictionarySlug.trim() || !manifest.bindings || typeof manifest.bindings !== "object"
    || Array.isArray(manifest.bindings)) return invalid();
  return { realRoot, manifest, language };
}

export function dictionarySlug(entry: DictionaryLookupPayload) {
  if (entry.dictionary && (entry.dictionary.id !== entry.dictionary_id
    || (entry.dictionary_slug != null && entry.dictionary_slug !== entry.dictionary.slug))) {
    throw new Error("invalid_audio_dictionary_identity");
  }
  return entry.dictionary?.slug ?? entry.dictionary_slug;
}

export function checkLanguage(selected: AudioBundle, entry: DictionaryLookupPayload) {
  if (!selected.language) return;
  const language = entry.language_code ?? entry.dictionary?.language_code;
  if (!language || tag(language) !== selected.language
    || (entry.dictionary && tag(entry.dictionary.language_code) !== selected.language)) {
    throw new Error("invalid_audio_dictionary_identity");
  }
}

// A per-request snapshot. An immutable directory must survive in-flight reads.
export async function openAudioCatalog() {
  const root = process.env.PREPARED_DICTIONARY_AUDIO_ROOT;
  if (!root) return null;
  const realRoot = await fs.realpath(root);
  const manifest = await readManifest(realRoot);
  if (manifest?.schema !== "prepared-dictionary-audio-catalog-v1") {
    const single = bundle(realRoot, manifest);
    return {
      slugs: [single.manifest.dictionarySlug],
      options: (slug: string): PronunciationOption[] => slug === single.manifest.dictionarySlug
        ? [{ id: "default", locale: null, isDefault: true }] : [],
      get: async (slug: string, id?: string) =>
        slug === single.manifest.dictionarySlug && (id === undefined || id === "default") ? single : null,
    };
  }
  const catalog = parseCatalog(manifest.dictionaries);
  return {
    slugs: [...catalog.keys()],
    options(slug: string): PronunciationOption[] {
      const pack = catalog.get(slug);
      if (!pack) return [];
      return Array.from(pack.variants, ([id, variant]) => ({
        id, locale: variant.locale, isDefault: id === pack.defaultLocale,
      }));
    },
    async get(slug: string, id?: string) {
      const pack = catalog.get(slug);
      if (!pack) return null;
      let key = pack.defaultLocale;
      if (id !== undefined) {
        if (!isPronunciationId(id)) return null;
        const [locale, suffix] = id.split(":");
        try { key = tag(locale) + (suffix ? ":" + suffix : ""); }
        catch { return null; }
      }
      const variant = pack.variants.get(key);
      if (!variant) return null;
      const directory = path.join(realRoot, variant.directory);
      if (await fs.realpath(directory) !== directory) throw new Error("invalid_audio_path");
      const child = bundle(directory, await readManifest(directory, variant.manifestSha256), pack.language);
      if (child.manifest.dictionarySlug !== slug) throw new Error("invalid_audio_dictionary_identity");
      return child;
    },
  };
}
