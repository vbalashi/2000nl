import { getUiMessages } from "@/lib/uiMessages";
import type { Catalog, Language } from "./model";
import type { DictionaryGames } from "./useDictionaryGames";
import type { MaterialOption } from "./materialOptions";
import { materialOptions } from "./materialOptions";

export function gameGroupName(id: string, language: Language, groups: Record<string, string>) {
  const copy = getUiMessages(language).dictionaryGames;
  if (id === "past_singular") return copy.pastSingular;
  if (id === "past_plural") return copy.pastPlural;
  return groups[id] ?? id;
}

// Keep hand-authored packs intact. Only a selected-material round gets the
// extra exercises, and only the selected source can introduce an outside word.
export function dictionaryOptions(content: Catalog, data: DictionaryGames, inside: boolean) {
  const entries = new Set(data.entryIds);
  const items = {...content.items};
  const bindings = {...content.bindings};
  const options = materialOptions(content, entries);
  const pools = new Map(options.map(option => [option.id, new Set(option.ids)]));
  const editorial = new Set<string>();
  const add = (pool: string, id: string) => {
    if (!pools.has(pool)) pools.set(pool, new Set());
    pools.get(pool)!.add(id);
  };
  for (const id of new Set(options.flatMap(option => option.ids))) {
    const item = items[id];
    editorial.add(item.key);
    if (item.skill === "past_singular" || item.skill === "past_plural") add(item.skill, id);
  }
  const synonyms = content.packs.synonyms?.flatMap(pack => pack.items) ?? [];
  for (const question of data.questions) {
    const {entryId, partnerEntryId, id, key, skill} = question;
    if (!entries.has(entryId) || (inside && partnerEntryId && !entries.has(partnerEntryId))) continue;
    if (editorial.has(key)) continue;
    if (partnerEntryId) {
      const manual = synonyms.filter(q => bindings[q]?.entryId === entryId &&
        bindings[q]?.partnerEntryId === partnerEntryId && items[q]?.skill === "synonym");
      if (manual.length) {
        manual.forEach(q => add("synonyms", q));
        continue;
      }
    }
    items[id] = question;
    bindings[id] = {entryId, partnerEntryId};
    add(skill === "synonym" ? "synonyms" : skill, id);
  }
  const choices: MaterialOption[] = Array.from(pools, ([id, questions]) => ({
    id, ids: [...questions], count: new Set([...questions].map(q => items[q].key)).size,
  }));
  return {catalog: {...content, items, bindings}, choices};
}
