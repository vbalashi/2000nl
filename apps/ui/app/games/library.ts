import { scopeMatchesSelection } from "@/components/training/wordlist/libraryGameSelection";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { fetchPlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import { EMPTY_LIBRARY_ENTRY_FILTERS, type LibraryMaterialScope } from "@/lib/platform/librarySearchScope";
import { fetchAvailableLists } from "@/lib/training/listService";
import type { GameLibrary } from "./picker";
import type { WordGamesSource } from "@/components/navigation/WordGamesContext";

export type GameLibraryRequest = { kind: "scope" } | { kind: "words" } | { kind: "collections"; ids: readonly string[] };

// Read the same groups the learner can open in the Library. Only fetch membership
// of checked collections. The general catalog and stories need no Library reads.
export async function loadGameLibrary(
  userId: string,
  signal: AbortSignal,
  request: GameLibraryRequest,
  source?: WordGamesSource,
): Promise<GameLibrary> {
  if (request.kind === "scope") {
    if (source?.kind !== "scope") throw new Error("Missing Library selection");
    const response = await fetch("/games/words", {
      method: "POST", headers: await authenticatedJsonHeaders(userId), cache: "no-store", signal,
      body: JSON.stringify({ ...source.selection, total: source.total }),
    });
    if (!response.ok) throw new Error("Game Library unavailable");
    const scope: unknown = await response.json();
    if (!scopeMatchesSelection(scope, source.selection, source.total)) throw new Error("Library selection changed");
    return { scope, selection: {...source.selection, total: source.total}, words: [], collections: [] };
  }
  const words = new Map<string, GameLibrary["words"][number]>();
  async function read(material: LibraryMaterialScope) {
    let cursor: string | null = null;
    do {
      signal.throwIfAborted();
      const page = await fetchPlatformV2LibraryGroupPage({
        query: "", expectedUserId: userId, cardTypeId: "word-to-definition",
        contentLanguageCode: "nl", translationTargetLanguageCode: null,
        libraryScope: { dictionaryIds: null, filters: EMPTY_LIBRARY_ENTRY_FILTERS, material },
        cursor, signal,
      });
      const matching = new Set(page.librarySearch?.matchingEntryIds);
      for (const group of page.groups) {
        const id = group.headwordGroupId;
        const senses = group.entries.filter(entry => entry.kind === "sense-card");
        const entryIds = senses.map(entry => entry.entryId).filter(entryId => matching.has(entryId));
        const first = senses[0];
        const description = first?.contentNodes.find(node => node.kind === "definition")?.text;
        const previous = words.get(id);
        words.set(id, {
          id, word: group.header.text, article: group.header.article,
          translation: description, entryIds,
          parts: [...new Set(senses.flatMap(sense => sense.partOfSpeech?.sourceValue ? [sense.partOfSpeech.sourceValue] : []))],
          collectionEntries: { ...previous?.collectionEntries, [material.id]: entryIds },
        });
      }
      if (page.nextGroupCursor && cursor === page.nextGroupCursor) throw new Error("Repeated Library page");
      cursor = page.nextGroupCursor;
    } while (cursor);
  }
  if (request.kind === "words") {
    const readWords = async () => fetch("/games/words", {
      headers: await authenticatedJsonHeaders(userId), cache: "no-store", signal,
    });
    let response = await readWords();
    if (response.status === 503 && !signal.aborted) {
      // Retry once after a transient database timeout, checking the account again.
      await new Promise(resolve => setTimeout(resolve, 500));
      signal.throwIfAborted();
      response = await readWords();
    }
    if (!response.ok) throw new Error("Game Library unavailable");
    const rows: GameLibrary["words"] = await response.json();
    return { words: rows.map(row => ({ ...row, collectionEntries: {} })), collections: [] };
  }
  const lists = await fetchAvailableLists(userId, "nl", signal);
  const collections = lists.filter((list) => list.type === "user" ||
    (source?.kind === "collection" && source.id === list.id));
  for (const list of collections) {
    if (request.ids.includes(list.id)) {
      await read({ kind: "collection", id: list.id, collectionType: list.type });
    }
  }
  return { words: [...words.values()], collections: collections.map(({ id, name }) => ({ id, name })) };
}
