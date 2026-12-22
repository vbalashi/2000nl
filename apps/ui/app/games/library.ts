import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { fetchPlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import { EMPTY_LIBRARY_ENTRY_FILTERS, type LibraryMaterialScope } from "@/lib/platform/librarySearchScope";
import { fetchAvailableLists } from "@/lib/training/listService";
import type { GameLibrary } from "./picker";
import type { WordGamesSource } from "@/components/navigation/WordGamesContext";

export type GameLibraryRequest = { kind: "words" } | { kind: "collections"; ids: readonly string[] };

// Read the same groups the learner can open in the Library. Only fetch membership
// of checked collections. The general catalog and stories need no Library reads.
export async function loadGameLibrary(
  userId: string,
  signal: AbortSignal,
  request: GameLibraryRequest,
  source?: WordGamesSource,
): Promise<GameLibrary> {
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
    // The picker index authorizes articles with all readable senses. A Library
    // filter may have selected just one of them. Never broaden it on re-read.
    const selected = new Set(source?.kind === "selection" ? source.articleIds : []);
    const allowed = new Set(source?.kind === "selection" ? source.entryIds : []);
    return { words: rows.map(row => {
      if (!selected.has(row.id)) return { ...row, collectionEntries: {} };
      const entryIds = row.entryIds.filter(id => allowed.has(id));
      return { ...row, collectionEntries: {}, entryIds,
        // The index preview belongs to the first sense of the full article.
        translation: entryIds[0] === row.entryIds[0] ? row.translation : undefined };
    }), collections: [] };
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
