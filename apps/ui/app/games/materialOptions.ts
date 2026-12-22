import { matchesMeaning } from "./matchedEntries";
import type { Catalog } from "./model";

export type MaterialOption = { id: string; count: number; ids: string[] };

// The home screen, a Library selection and a Progress topic must agree on
// coverage. Stories are ordered scenes and never supply individual questions.
export function materialOptions(content: Catalog, entries?: Set<string>, learning?: Set<string>): MaterialOption[] {
  if (learning && !entries) return [];
  const { packs, items, bindings } = content;
  const allowed = entries ?? new Set(Object.values(bindings ?? {}).flatMap(binding =>
    binding.partnerEntryId ? [binding.entryId, binding.partnerEntryId] : [binding.entryId]));
  return Object.keys(packs).filter(id => id !== "stories").flatMap(id => {
    const ids = [...new Set(packs[id].flatMap(pack => pack.items))].filter(key =>
      items[key] && matchesMeaning(items[key], bindings?.[key], allowed, learning));
    const count = new Set(ids.map(key => items[key].key)).size;
    return count ? [{ id, count, ids }] : [];
  });
}
