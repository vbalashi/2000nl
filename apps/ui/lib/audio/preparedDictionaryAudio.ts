import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type {DictionaryLookupPayload} from "../platform/lookupService";
const hash=(value:string|Buffer)=>crypto.createHash("sha256").update(value).digest("hex");
async function loadBundle() {
  const root=process.env.PREPARED_DICTIONARY_AUDIO_ROOT;
  if(!root)return null;
  const realRoot=await fs.realpath(root);
  const manifest=JSON.parse(await fs.readFile(path.join(realRoot,"manifest.json"),"utf8"));
  if(manifest.schema!=="prepared-dictionary-audio-v1"||typeof manifest.dictionarySlug!=="string")throw new Error("invalid_audio_manifest");
  return {realRoot,manifest};
}

function bindingFor(bundle:NonNullable<Awaited<ReturnType<typeof loadBundle>>>,entry:DictionaryLookupPayload,text:string) {
  const {manifest}=bundle;
  if(entry.dictionary&&entry.dictionary.id!==entry.dictionary_id)throw new Error("invalid_audio_dictionary_identity");
  const dictionarySlug=entry.dictionary?.slug??entry.dictionary_slug;
  if(dictionarySlug!==manifest.dictionarySlug)return null;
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

// Read the index once per lookup. Only an availability bit leaves the server.
export async function preparedAudioAvailability() {
  const bundle=await loadBundle().catch(()=>null);
  return (entry:DictionaryLookupPayload)=>{
    try { return Boolean(bundle && bindingFor(bundle,entry,entry.headword)); }
    catch { return false; }
  };
}

/** Caller must authorize the source before resolution and reauthorize before delivery. */
export async function resolvePreparedDictionaryAudio(entry:DictionaryLookupPayload,text:string):Promise<{audio:Buffer;cached:true}|null>{
  const bundle=await loadBundle();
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
