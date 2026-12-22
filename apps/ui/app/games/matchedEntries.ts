import type { GameLibrary, Material } from "./picker";
import type { Item } from "./model";

export type QuestionBinding = { entryId: string; partnerEntryId?: string };

// Use the full set of applicable questions, not just the upcoming round.
export function playableWordIds(library: GameLibrary, questions: string[], bindings?: Record<string, QuestionBinding>) {
  const covered = new Set<string>();
  for (const id of questions) {
    const binding = bindings?.[id];
    if (!binding) continue;
    covered.add(binding.entryId);
    if (binding.partnerEntryId) covered.add(binding.partnerEntryId);
  }
  return new Set(library.words.filter(word => word.entryIds.some(id => covered.has(id))).map(word => word.id));
}

export function selectedEntryIds(library: GameLibrary | undefined, material: Material) {
  const entries = new Set<string>();
  if (!library || material.source === "gameMaterial") return entries;
  const selected = new Set(material.words);
  for (const word of library.words) {
    if (material.source === "words" && selected.has(word.id)) {
      for (const id of word.entryIds) entries.add(id);
    }
    if (material.source === "collections") {
      for (const list of material.collections) {
        for (const id of word.collectionEntries[list] ?? []) entries.add(id);
      }
    }
  }
  return entries;
}

// A spelling is insufficient evidence, even for an article exercise.
// Both meanings must be available. In learning mode either may be the anchor.
export function matchesMeaning(
  item: Pick<Item, "partner"> & Partial<Pick<Item, "skill">>,
  binding: QuestionBinding | undefined,
  entries: ReadonlySet<string>,
  learning?: ReadonlySet<string>,
) {
  if (!binding || !entries.has(binding.entryId)) return false;
  const partner = binding.partnerEntryId;
  if (partner) return entries.has(partner) && (!learning || learning.has(binding.entryId) || learning.has(partner));
  return !item.partner && item.skill !== "synonym" && item.skill !== "antonym" &&
    (!learning || learning.has(binding.entryId));
}
