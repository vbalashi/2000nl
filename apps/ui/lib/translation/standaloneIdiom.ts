import type { DictionaryLookupPayload } from "../platform/lookupService";
import { readSenseInventory } from "../platform/dictionarySenseInventory";

// Classification is supplied by the dictionary owner. A changed sense must be
// reclassified, even if its spelling and database ID stayed the same.
let loaded: { file: string; find: ReturnType<typeof readSenseInventory> } | undefined;

export function isStandaloneIdiom(entryId: string, revision: string, entry?: DictionaryLookupPayload): boolean {
  const file = process.env.DICTIONARY_IDIOMS_FILE?.trim();
  if (!file) return false;
  if (loaded?.file !== file) {
    loaded = { file, find: readSenseInventory(file, "idioms") };
  }
  return loaded.find(entryId, entry) === revision;
}
