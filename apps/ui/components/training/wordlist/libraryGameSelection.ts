import { fetchDictionaryCategoryPage } from "@/lib/platform/dictionaryCategorySearch";
import { fetchPlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import type { WordsBulkRequest } from "@/lib/platform/wordsBulkClient";
import type { WordGamesSource } from "@/components/navigation/WordGamesContext";

export type GameSelection = Omit<WordsBulkRequest, "listId">;

// Select-all uses exclusions, never a list of the currently visible rows.
// Read the same scope as Library and fail closed if its membership has changed.
export async function collectGameSelection(
  userId: string,
  selection: GameSelection,
  total: number | null,
  known: ReadonlyMap<string, string>,
  signal: AbortSignal,
): Promise<Extract<WordGamesSource, { kind: "selection" }>> {
  const { groups, all, category, query, language, dictionaryIds, filters, material } = selection;
  const changed = () => new Error("library_selection_changed");
  const words = new Map(known);
  if (all) {
    if (!total || total > 2500) throw changed();
    if (words.size !== total) {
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
            words.set(hit.headwordGroupId, hit.entry.headword);
          }
          cursor = page.page.nextCursor;
          if (page.page.hasMore && !cursor) throw changed();
        } else {
          const page = await fetchPlatformV2LibraryGroupPage({
            expectedUserId: userId, contentLanguageCode: language, query: query.trim(),
            cardTypeId: "word-to-definition", translationTargetLanguageCode: null,
            libraryScope: { dictionaryIds, filters, material }, cursor, signal,
          });
          for (const group of page.groups) {
            if (group.senseCount > 0) words.set(group.headwordGroupId, group.header.text);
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
  const articleIds = all ? [...words.keys()] : groups;
  if (!articleIds.length) throw changed();
  return { kind: "selection", articleIds, words: articleIds.map(id => {
    const word = words.get(id);
    if (!word?.trim()) throw changed();
    return word;
  }) };
}
