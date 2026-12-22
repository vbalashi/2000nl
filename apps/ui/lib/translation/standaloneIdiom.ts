import { readFileSync } from "node:fs";

// Classification is supplied by the dictionary owner. A changed sense must be
// reclassified, even if its spelling and database ID stayed the same.
let loaded: { file: string; entries: Map<string, string> } | undefined;

export function isStandaloneIdiom(entryId: string, revision: string): boolean {
  const file = process.env.DICTIONARY_IDIOMS_FILE?.trim();
  if (!file) return false;
  if (loaded?.file !== file) {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid_idiom_inventory");
    const entries = new Map<string, string>();
    for (const [id, fingerprint] of Object.entries(data)) {
      if (!id || typeof fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(fingerprint)) {
        throw new Error("invalid_idiom_binding");
      }
      entries.set(id, fingerprint);
    }
    loaded = { file, entries };
  }
  return loaded.entries.get(entryId) === revision;
}
