import { useMemo } from "react";
import { useCollectionPreviews, type CollectionPreview } from "@/lib/collectionPreview";
import type { WordListSummary } from "@/lib/types";
import { parseEntry } from "./model";

export function useCollectionArtwork(lists: readonly WordListSummary[], language: string) {
  const previews = useCollectionPreviews();
  return useMemo(() => {
    const matches = new Map<string, CollectionPreview>();
    if (!previews.length) return matches;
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
  }, [lists, language, previews]);
}

// Russian editorial copy and its associated actions remain locale-specific.
export function useFeaturedCollections(lists: readonly WordListSummary[], language: string, locale: string) {
  const artwork = useCollectionArtwork(lists, language);
  return useMemo(() => locale === "ru" ? artwork : new Map<string, CollectionPreview>(), [artwork, locale]);
}
