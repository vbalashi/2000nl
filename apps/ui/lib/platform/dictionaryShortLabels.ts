import { join } from "node:path";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { TranslationOverlay } from "../types";
import type { DictionaryLookupPayload } from "./lookupService";

// Bind the reviewed wording to the actual output. A provider can return a
// different translation for the same request fingerprint.
export function shortLabelDigest(revision: string, title: string, definition: string) {
  return createHash("sha256")
    .update(JSON.stringify([revision, title.trim(), definition.trim()]))
    .digest("hex");
}

type ResolveLabel = (
  entry: DictionaryLookupPayload,
  revision: string,
  overlay: TranslationOverlay,
) => string | undefined;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

// A full edition contains thousands of records. Share the parse across requests
// and concurrent readers. Only cache existing files, with a bounded working set.
const inventories = new Map<string, {
  version: string;
  data: Promise<Record<string, unknown>>;
}>();

async function inventory(target: string, file: string) {
  const info = await stat(file, { bigint: true });
  const version = JSON.stringify([file, String(info.dev), String(info.ino), String(info.ctimeNs), String(info.size)]);
  const cached = inventories.get(target);
  if (cached?.version === version) return cached.data;
  const data = readFile(file, "utf8").then(text => record(JSON.parse(text)));
  if (inventories.size >= 12 && !cached) {
    const oldest = inventories.keys().next().value;
    if (oldest) inventories.delete(oldest);
  }
  inventories.set(target, { version, data });
  try {
    return await data;
  } catch (error) {
    if (inventories.get(target)?.data === data) inventories.delete(target);
    throw error;
  }
}

// Missing or stale bindings never affect readiness or trigger a translation.
export async function readDictionaryShortLabels(target: string): Promise<ResolveLabel | undefined> {
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/.test(target) || target === "off") return;
  const directory = process.env.DICTIONARY_SHORT_LABELS_DIR?.trim();
  // Older deployments supply individual paths instead of a directory.
  const file = directory ? join(directory, `short-labels-${target}.json`)
    : target === "ru" ? process.env.DICTIONARY_SHORT_LABELS_FILE?.trim()
    : target === "en" ? process.env.DICTIONARY_SHORT_LABELS_EN_FILE?.trim() : undefined;
  if (!file) return;
  try {
    const data = await inventory(target, file);
    if (data.schema !== "dictionary-short-labels-v1" || data.target !== target ||
        data.source !== "nl" || typeof data.dictionarySlug !== "string" || !data.dictionarySlug ||
        typeof data.scheme !== "string" || !data.scheme) return;
    const entries = record(data.entries);
    return (entry, revision, overlay) => {
      if (entry.language_code !== data.source || (entry.management_kind && entry.management_kind !== "source") ||
          (entry.dictionary?.kind ?? entry.dictionary_kind) !== "curated" ||
          (entry.dictionary?.slug ?? entry.dictionary_slug) !== data.dictionarySlug) return;
      const raw = record(entry.raw);
      const source = record(raw._source);
      const key = source.source_entry_key;
      if (source.identity_scheme_version !== data.scheme || typeof key !== "string" ||
          !Object.hasOwn(entries, key) || !Array.isArray(raw.meanings) || raw.meanings.length !== 1) return;
      const { label, digest } = record(entries[key]);
      const title = overlay.headword;
      const definition = overlay.meanings?.[0]?.definition;
      if (typeof title !== "string" || !title.trim() || typeof definition !== "string" || !definition.trim() ||
          typeof label !== "string" || !label.trim() || label.length > 24 ||
          !/^\S+(?: \S+){0,2}$/u.test(label) || /[\p{Cc}\p{Cf}]/u.test(label)) return;
      if (digest === shortLabelDigest(revision, title, definition)) return label;
    };
  } catch {
    return;
  }
}
