import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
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

// One optional, partial inventory per lookup. A missing or stale binding
// must never affect translation readiness or trigger a translation request.
export async function readDictionaryShortLabels(target: string): Promise<ResolveLabel | undefined> {
  const file = process.env.DICTIONARY_SHORT_LABELS_FILE?.trim();
  if (!file || target !== "ru") return;
  try {
    const data = record(JSON.parse(await readFile(file, "utf8")));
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
