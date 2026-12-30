import type { PronunciationOption } from "./pronunciationOptions";
import fs from "node:fs/promises";
import path from "node:path";
import {checkLanguage, dictionarySlug, hash, openAudioCatalog, type AudioBundle} from "./preparedAudioCatalog";
import type {DictionaryLookupPayload} from "../platform/lookupService";

export function preparedUnitHeadword(entry: DictionaryLookupPayload) {
  const lexical = (entry.raw as { lexical_v1?: { unit_headword?: unknown } } | null)?.lexical_v1;
  const text = typeof lexical?.unit_headword === "string" ? lexical.unit_headword.trim() : "";
  return text && text.length <= 160 ? text : null;
}

function bindingFor(bundle: AudioBundle,entry:DictionaryLookupPayload,text:string) {
  const {manifest}=bundle;
  if(dictionarySlug(entry)!==manifest.dictionarySlug)return null;
  checkLanguage(bundle, entry);
  const raw=entry.raw as Record<string,unknown>;
  const source=raw?._source as Record<string,unknown>|undefined;
  const key=source?.source_entry_key;
  // A prepared bundle may cover only part of the dictionary.
  if(typeof key!=="string"||!key.trim())throw new Error("prepared_audio_missing_identity");
  if(!Object.hasOwn(manifest.bindings,key))return null;
  const binding=manifest.bindings[key];
  // Older packages use the index headword. An expression can have its own recording.
  const sourceTexts = [text.trim(), preparedUnitHeadword(entry)];
  if (!sourceTexts.some(sourceText => sourceText && binding.textSha256 === hash(sourceText)) ||
    typeof binding.assetPath !== "string" || typeof binding.sha256 !== "string") {
    throw new Error("prepared_audio_stale");
  }
  return binding as {assetPath:string;sha256:string};
}

// Load at most one default bundle per dictionary in this lookup.
export async function preparedAudioAvailability(entries?: readonly DictionaryLookupPayload[]) {
  const catalog = await openAudioCatalog().catch(() => null);
  const bundles = new Map<string, AudioBundle>();
  if (catalog) {
    const wanted = new Set(entries?.map(e => e.dictionary?.slug ?? e.dictionary_slug) ?? catalog.slugs);
    await Promise.all(catalog.slugs.filter(slug => wanted.has(slug)).map(async slug => {
      const selected = await catalog.get(slug).catch(() => null);
      if (selected) bundles.set(slug, selected);
    }));
  }
  return (entry: DictionaryLookupPayload) => {
    try {
      const selected = bundles.get(dictionarySlug(entry) ?? "");
      return Boolean(selected && bindingFor(selected, entry, entry.headword));
    } catch { return false; }
  };
}

async function assetFile(root: string, assetPath: string) {
  const file = await fs.realpath(path.resolve(root, assetPath));
  if (!file.startsWith(root + path.sep) || !file.endsWith(".mp3")) throw new Error("invalid_audio_path");
  return file;
}

// Inspect indexes and file metadata only. Verify the selected bytes on delivery.
export async function listPreparedPronunciations(entry: DictionaryLookupPayload, text: string) {
  const catalog = await openAudioCatalog();
  const slug = dictionarySlug(entry);
  const available: PronunciationOption[] = [];
  if (!catalog || !slug) return available;
  for (const option of catalog.options(slug)) {
    try {
      const selected = await catalog.get(slug, option.id);
      if (!selected) continue;
      const binding = bindingFor(selected, entry, text);
      if (!binding || !/^[a-f0-9]{64}$/.test(binding.sha256)) continue;
      const stat = await fs.stat(await assetFile(selected.realRoot, binding.assetPath));
      if (stat.isFile() && stat.size > 0) available.push(option);
    } catch {
      // A damaged or outdated variant must not hide another valid variant.
    }
  }
  return available;
}

export class PreparedAudioMissing extends Error {}

/** Caller must authorize the source before resolution and reauthorize before delivery. */
export async function resolvePreparedDictionaryAudio(entry:DictionaryLookupPayload,text:string,pronunciationId?:string):Promise<{audio:Buffer;cached:true}|null>{
  const catalog = await openAudioCatalog();
  if (!catalog) return null;
  const slug = dictionarySlug(entry);
  const bundle = slug ? await catalog.get(slug, pronunciationId) : null;
  if(!bundle)return null;
  const {realRoot}=bundle;
  const binding=bindingFor(bundle,entry,text);
  if (!binding) throw new PreparedAudioMissing("prepared_audio_missing_binding");
  const file = await assetFile(realRoot, binding.assetPath);
  const audio=await fs.readFile(file);
  if(hash(audio)!==binding.sha256)throw new Error("corrupt_prepared_audio");
  return {audio,cached:true};
}
