import { readFileSync } from "node:fs";
import type { DictionaryLookupPayload } from "./lookupService";

type Source = Pick<DictionaryLookupPayload, "raw" | "language_code" | "management_kind" | "dictionary_kind" | "dictionary">;
type Purpose = "idioms" | "recall";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// A database UUID identifies a local row. A source key identifies the same
// dictionary meaning across installations, including the translation worker.
export function readSenseInventory(file: string, purpose: Purpose) {
  const data: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!record(data)) throw new Error("invalid_sense_inventory");
  const portable = Object.hasOwn(data, "schemaVersion");
  const bindings = portable ? data.entries : data;
  if (!record(bindings) || (portable && (
    data.schemaVersion !== 2 || data.purpose !== purpose ||
    typeof data.language !== "string" || !data.language ||
    typeof data.identitySchemeVersion !== "string" || !data.identitySchemeVersion
  ))) throw new Error("invalid_sense_inventory");
  const entries = new Map<string, string>();
  for (const [key, digest] of Object.entries(bindings)) {
    if (!key || typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))
      throw new Error("invalid_sense_binding");
    entries.set(key, digest);
  }

  return (entryId: string, entry?: Source): string | undefined => {
    if (!portable) return entries.get(entryId);
    if (!entry || entry.language_code !== data.language ||
        (entry.management_kind && entry.management_kind !== "source") ||
        entry.dictionary_kind === "user" || entry.dictionary?.kind === "user" ||
        !record(entry.raw) || !record(entry.raw._source)) return;
    const source = entry.raw._source;
    if (source.identity_scheme_version !== data.identitySchemeVersion || typeof source.source_entry_key !== "string") return;
    return entries.get(source.source_entry_key);
  };
}
