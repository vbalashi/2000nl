import fs from "node:fs/promises";
import path from "node:path";
import {checkLanguage, dictionarySlug, hash, openAudioCatalog, type AudioBundle} from "./preparedAudioCatalog";
import type {DictionaryLookupPayload} from "../platform/lookupService";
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
  if(binding.textSha256!==hash(text.trim())||typeof binding.assetPath!=="string"||typeof binding.sha256!=="string")throw new Error("prepared_audio_stale");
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

/** Caller must authorize the source before resolution and reauthorize before delivery. */
export async function resolvePreparedDictionaryAudio(entry:DictionaryLookupPayload,text:string,locale?:string):Promise<{audio:Buffer;cached:true}|null>{
  const catalog = await openAudioCatalog();
  if (!catalog) return null;
  const slug = dictionarySlug(entry);
  const bundle = slug ? await catalog.get(slug, locale) : null;
  if(!bundle)return null;
  const {realRoot}=bundle;
  const binding=bindingFor(bundle,entry,text);
  if(!binding)return null;
  const file=await fs.realpath(path.resolve(realRoot,binding.assetPath));
  if(!file.startsWith(realRoot+path.sep)||!file.endsWith(".mp3"))throw new Error("invalid_audio_path");
  const audio=await fs.readFile(file);
  if(hash(audio)!==binding.sha256)throw new Error("corrupt_prepared_audio");
  return {audio,cached:true};
}
