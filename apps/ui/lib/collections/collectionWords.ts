export type CollectionWordScope = {
  id: string;
  language: string;
  kind: "user" | "editorial" | "received";
};

export type CollectionWord = {
  id: string;
  dictionaryId: string | null;
  groupId: string | null;
  word: string;
  part: string;
  definition: string;
  known: boolean;
};

const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function collectionWordScope(query: URLSearchParams) {
  const id = query.get("id");
  const kind = query.get("kind");
  const language = query.get("language");
  const view = query.get("view");
  if (query.size !== 4 || !uuid(id) || !language || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)
    || (kind !== "user" && kind !== "editorial" && kind !== "received")
    || (view !== "words" && view !== "summary")) return null;
  return { id, kind, language, view } as const;
}

export function parseCollectionCoverage(value: unknown, scope: CollectionWordScope) {
  if (!value || typeof value !== "object") return null;
  const { id, kind, language, started, known, total } = value as Record<string, unknown>;
  if (id !== scope.id || kind !== scope.kind || language !== scope.language ||
    !count(started) || !count(known) || !count(total) || known > started || started > total) return null;
  return { id, kind, language, started, known, total };
}

// The RPC returns the complete, deduplicated projection in one snapshot.
// Never show the first page's count or an incomplete filter as a full result.
export function parseCollectionWords(value: unknown, scope: CollectionWordScope) {
  const coverage = parseCollectionCoverage(value, scope);
  const rows = (value as { words?: unknown } | null)?.words;
  if (!coverage || !Array.isArray(rows) || rows.length !== coverage.total) return null;
  const words: CollectionWord[] = [];
  const seen = new Set<string>();
  let knownCount = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") return null;
    const { id, dictionaryId, groupId, word, part, definition, known } = row;
    if (!uuid(id) || seen.has(id) || (dictionaryId !== null && !uuid(dictionaryId)) ||
      (groupId !== null && !uuid(groupId)) || typeof word !== "string" || !word.trim() ||
      typeof part !== "string" || typeof definition !== "string" || typeof known !== "boolean") return null;
    seen.add(id);
    if (known) knownCount++;
    words.push({ id, dictionaryId, groupId, word, part, definition, known });
  }
  return knownCount === coverage.known ? { ...coverage, words } : null;
}

export function containsCollectionWord(word: CollectionWord, query: string) {
  const term = query.trim().toLowerCase();
  return word.word.toLowerCase().includes(term) || word.definition.toLowerCase().includes(term);
}
