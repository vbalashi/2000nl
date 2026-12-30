import { readFileSync } from "node:fs";
import type { DictionaryLookupPayload } from "./lookupService";

type Source = Pick<
  DictionaryLookupPayload,
  "raw" | "language_code" | "management_kind" | "dictionary_kind" | "dictionary"
>;
type Purpose = "idioms" | "recall";
type FindSense = (entryId: string, entry?: Source) => string | undefined;
type Bindings = Map<string, string>;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function requireFields(value: Record<string, unknown>, fields: string[]) {
  if (Object.keys(value).length !== fields.length || !fields.every(field => Object.hasOwn(value, field)))
    throw new Error("invalid_sense_inventory");
}

function readBindings(value: unknown, strict = false): Bindings {
  if (!record(value)) throw new Error("invalid_sense_inventory");
  const entries: Bindings = new Map();
  for (const [key, digest] of Object.entries(value)) {
    if (!key || (strict && key.trim() !== key) || typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))
      throw new Error("invalid_sense_binding");
    entries.set(key, digest);
  }
  return entries;
}

// A database UUID identifies a local row. A source key identifies the same
// dictionary meaning across installations, including the translation worker.
export function readSenseInventory(file: string, purpose: Purpose): FindSense {
  const data: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!record(data)) throw new Error("invalid_sense_inventory");
  if (!Object.hasOwn(data, "schemaVersion")) {
    const local = readBindings(data);
    return entryId => local.get(entryId);
  }
  if (data.purpose !== purpose) throw new Error("invalid_sense_inventory");
  const multi = data.schemaVersion === 3;
  if (multi) requireFields(data, ["schemaVersion", "purpose", "inventories"]);
  else if (data.schemaVersion !== 2) throw new Error("invalid_sense_inventory");
  const inventories = multi ? data.inventories : [data];
  if (!Array.isArray(inventories) || !inventories.length) throw new Error("invalid_sense_inventory");

  // Index both dimensions separately. Never let a later inventory overwrite
  // an earlier namespace, even if the two binding sets happen to be disjoint.
  const languages = new Map<string, Map<string, Bindings>>();
  for (const item of inventories) {
    if (!record(item)) throw new Error("invalid_sense_inventory");
    if (multi) requireFields(item, ["language", "identitySchemeVersion", "entries"]);
    const { language, identitySchemeVersion: scheme, entries } = item;
    if (typeof language !== "string" || !language || typeof scheme !== "string" || !scheme ||
        (multi && (language.trim() !== language || scheme.trim() !== scheme)))
      throw new Error("invalid_sense_inventory");
    const schemes = languages.get(language) ?? new Map<string, Bindings>();
    if (schemes.has(scheme)) throw new Error("invalid_sense_inventory");
    schemes.set(scheme, readBindings(entries, multi));
    languages.set(language, schemes);
  }

  return (_entryId, entry) => {
    // The worker RPC omits management_kind and dictionary metadata. Bulk
    // input need not have an installation-specific dictionary ID or slug.
    if (!entry || !entry.language_code ||
        (entry.management_kind && entry.management_kind !== "source") ||
        entry.dictionary_kind === "user" || entry.dictionary?.kind === "user" ||
        !record(entry.raw) || !record(entry.raw._source)) return;
    const { identity_scheme_version: scheme, source_entry_key: key } = entry.raw._source;
    if (typeof scheme !== "string" || typeof key !== "string") return;
    return languages.get(entry.language_code)?.get(scheme)?.get(key);
  };
}
