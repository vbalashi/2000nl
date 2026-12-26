/** First-party Library query scope; exact group reads never carry this selection. */
import {parseCollectionProgressFilter,type CollectionProgressFilter,parseVocabularySelection,type VocabularySelection} from "@/lib/vocabulary/selection";
import {VOCABULARY_PARTS,type VocabularyPart} from "@/lib/vocabulary/partsOfSpeech";
export const LIBRARY_PARTS = VOCABULARY_PARTS.map(part=>part.id);
export type LibraryPart = VocabularyPart;
export type LibraryEntryFilters = {
  vocabulary?:VocabularySelection;
  sort?:"alphabetical"|"recent"|"spoken"|"written";
  parts: LibraryPart[];
  article: "de" | "het" | null;
};
export const EMPTY_LIBRARY_ENTRY_FILTERS: LibraryEntryFilters = { parts: [], article: null };
export type LibraryMaterialScope =
  | ({ kind: "collection"; id: string; collectionType: "user" | "curated" } & CollectionProgressFilter)
  | { kind: "label"; id: string };
export type LibrarySearchScope = {
  material?: LibraryMaterialScope;
  dictionaryIds: string[] | null;
  filters?: LibraryEntryFilters;
};
export type LibrarySearchSummary = {
  unavailableEntryCount?: number;
  totalGroups: number;
  totalMeanings?: number;
  matchingEntryIds: string[];
};
/** Missing filters retain the migration-185 boundary; null/malformed filters fail closed. */
export function parseLibraryEntryFilters(value: unknown): LibraryEntryFilters | undefined | null {
  if (value === undefined)
    return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value))
    return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !["parts","article","vocabulary","sort"].includes(key)))
    return null;
  const parts = record.parts === undefined ? [] : record.parts;
  const article = record.article === undefined ? null : record.article;
  if (!Array.isArray(parts) || parts.length > LIBRARY_PARTS.length ||
    parts.some(part => typeof part !== "string" || !LIBRARY_PARTS.includes(part as LibraryPart)) ||
    (article !== null && article !== "de" && article !== "het") ||
    (article !== null && !parts.includes("noun")))
    return null;
  const vocabulary=record.vocabulary===undefined?undefined:parseVocabularySelection(record.vocabulary);
  if(vocabulary===null||(record.sort!==undefined&&(typeof record.sort!=="string"||!["alphabetical","recent","spoken","written"].includes(record.sort))))return null;
  return { parts: [...new Set(parts as LibraryPart[])].sort(), article,...(vocabulary?{vocabulary}:{}),...(record.sort?{sort:record.sort as LibraryEntryFilters["sort"]}:{}) };
}
export function parseLibrarySearchScope(value: unknown): LibrarySearchScope | null {
  if (value === undefined || value === null)
    return { dictionaryIds: null };
  if (!Array.isArray(value) || value.length > 100 || value.some(id => typeof id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))
    return null;
  return { dictionaryIds: [...new Set(value.map(id => id.toLowerCase()))].sort() };
}
const partAliases: Record<string, LibraryPart> = {
  zn: "noun", ww: "verb", bn: "adjective", bw: "adverb", vnw: "pronoun",
  vz: "preposition", vw: "conjunction", tw: "numeral", lidw: "article", tsw: "interjection", afk: "abbreviation", vv: "prefix",
};
/** Mirrors the DB predicate only to choose a preview sense; never filters paginated groups. */
export function libraryEntryMatchesFilters(partValue: string | null | undefined, gender: string | null | undefined, filters: LibraryEntryFilters): boolean {
  const source = (partValue ?? "").trim().toLowerCase();
  const part = partAliases[source] ?? source;
  return (!filters.parts.length || filters.parts.includes(part as LibraryPart)) &&
    (!filters.article || part !== "noun" ||
      (gender ?? "").trim().toLowerCase().split(/\s*[/,]\s*/).includes(filters.article));
}

/** A material scope is a typed identity, never a client-supplied owner or entry list. */
export function parseLibraryMaterialScope(value: unknown): LibraryMaterialScope | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(record.id)) return null;
  const id = record.id.toLowerCase();
  if (record.kind === "label" && Object.keys(record).every(key => key === "kind" || key === "id"))
    return { kind: "label", id };
  if (record.kind === "collection" && (record.collectionType === "user" || record.collectionType === "curated") &&
    Object.keys(record).every(key => ["kind", "id", "collectionType", "progress", "contains"].includes(key))) {
    const projection = parseCollectionProgressFilter(record);
    return projection && { kind: "collection", id, collectionType: record.collectionType, ...projection };
  }
  return null;
}

/** Validate the full selection together so an invalid filter cannot widen a search. */
export function parseLibrarySelection(value: unknown): LibrarySearchScope | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const scope = parseLibrarySearchScope(input.dictionaryIds);
  const filters = parseLibraryEntryFilters(input.filters);
  const material = parseLibraryMaterialScope(input.material);
  if (!scope || filters === null || material === null || (material && scope.dictionaryIds !== null)) return null;
  return { ...scope, filters, material };
}
