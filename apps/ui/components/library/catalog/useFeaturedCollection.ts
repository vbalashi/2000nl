import { useMemo } from "react";
import { useCollectionPreviews, type CollectionPreview } from "@/lib/collectionPreview";
import type { WordListSummary } from "@/lib/types";
import { parseEntry } from "./model";

export function useFeaturedCollections(lists: readonly WordListSummary[], language: string, locale: string) {
  const previews = useCollectionPreviews();
  return useMemo(() => {
    const matches = new Map<string, CollectionPreview>();
    if (locale !== "ru" || !previews.length) return matches;
    const curated = new Map(lists.filter(item => item.type === "curated").map(item => [item.id, item]));
    for (const preview of previews) {
      if (preview.language !== language) continue;
      const list = curated.get(preview.listId);
      const entry = list && parseEntry(list, language);
      if (!entry || (entry.topic === null ? "KNM" : entry.badge) !== preview.level ||
        entry.collection.item_count !== preview.count || !entry.collection.available_item_count ||
        entry.collection.name !== preview.title) continue;
      matches.set(preview.listId, preview);
    }
    return matches;
  }, [lists, language, locale, previews]);
}
