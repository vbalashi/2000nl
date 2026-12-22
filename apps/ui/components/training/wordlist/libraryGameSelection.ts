import { fetchDictionaryCategoryPage } from "@/lib/platform/dictionaryCategorySearch";
import { fetchPlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import type { WordsBulkRequest } from "@/lib/platform/wordsBulkClient";
import type { WordGamesSource } from "@/components/navigation/WordGamesContext";

export type GameArticle = { word: string; entryIds: readonly string[] };
export type GameSelection = Omit<WordsBulkRequest, "listId">;

// Select-all uses exclusions, never a list of the currently visible rows.
// Read the same scope as Library and fail closed if its membership has changed.
export async function collectGameSelection(
  userId: string,
  selection: GameSelection,
  total: number | null,
  known: ReadonlyMap<string, GameArticle>,
  signal: AbortSignal,
): Promise<Extract<WordGamesSource, { kind: "selection" }>> {
  const { groups, all, category, query, language, dictionaryIds, filters, material } = selection;
  const changed = () => new Error("library_selection_changed");
  const words = new Map(known);
  if (all) {
    if (!total || total > 2500) throw changed();
    // Category cursors count meanings. Even a page containing every article
    // can have a sibling meaning on its next page.
    if (category === "headwords" || words.size !== total) {
      words.clear();
      const cursors = new Set<string>();
      let cursor: string | null = null;
      do {
        signal.throwIfAborted();
        if (category === "headwords") {
          const page = await fetchDictionaryCategoryPage({
            userId, languageCode: language, query: query.trim(), dictionaryId: dictionaryIds?.[0] ?? null,
            filters, material, signal,
          }, "headwords", cursor);
          for (const hit of page.items) {
            if (!hit.headwordGroupId) throw changed();
            const previous = words.get(hit.headwordGroupId);
            words.set(hit.headwordGroupId, {
              word: hit.entry.headword,
              entryIds: [...(previous?.entryIds ?? []), hit.entry.id],
            });
          }
          cursor = page.page.nextCursor;
          if (page.page.hasMore && !cursor) throw changed();
        } else {
          const page = await fetchPlatformV2LibraryGroupPage({
            expectedUserId: userId, contentLanguageCode: language, query: query.trim(),
            cardTypeId: "word-to-definition", translationTargetLanguageCode: null,
            libraryScope: { dictionaryIds, filters, material }, cursor, signal,
          });
          if (!page.librarySearch) throw changed();
          const matching = new Set(page.librarySearch.matchingEntryIds);
          for (const group of page.groups) {
            const entryIds = group.entries.flatMap(entry =>
              entry.kind === "sense-card" && matching.has(entry.entryId) ? [entry.entryId] : []);
            words.set(group.headwordGroupId, { word: group.header.text, entryIds });
          }
          cursor = page.nextGroupCursor;
        }
        if (cursor && cursors.has(cursor)) throw changed();
        if (cursor) cursors.add(cursor);
      } while (cursor);
    }
    if (words.size !== total) throw changed();
    for (const id of groups) if (!words.delete(id)) throw changed();
  }
  signal.throwIfAborted();
  const articleIds = (all ? [...words.keys()] : groups).filter(id => {
    const article = words.get(id);
    if (!article?.word.trim()) throw changed();
    return article.entryIds.length > 0;
  });
  if (!articleIds.length) throw changed();
  const entryIds = [...new Set(articleIds.flatMap(id => words.get(id)!.entryIds))];
  return { kind: "selection", articleIds, entryIds, words: articleIds.map(id => words.get(id)!.word) };
}
