import { parseEditorialExercise, type Exercise } from "@/lib/collections/editorialExercise";
import type { WordListSummary } from "@/lib/types";

export type CatalogMode = "topics" | "levels" | "knm";

export type CatalogEntry = {
  collection: WordListSummary;
  badge: string;
  // KNM sections are numbered, with no CEFR level or topic.
  topic: string | null;
  exercise?: Exercise;
};

export function parseEntry(collection: WordListSummary, language: string): CatalogEntry | null {
  if (
    collection.type !== "curated" || collection.is_starter ||
    !language || collection.language_code !== language
  ) return null;

  const description = collection.description?.trim() ?? "";
  const section = /^KNM *· *([1-8])$/.exec(description);
  if (section) return { collection, badge: `KNM ${section[1]}`, topic: null };

  const exercise = parseEditorialExercise(collection.description);
  if (exercise) return { collection, badge: exercise.level, topic: exercise.goal, exercise };

  const match = /^([ABC][12]) *· *([^·\r\n]+)$/.exec(description);
  if (!match) return null;
  return { collection, badge: match[1], topic: match[2].trim() };
}

export function hasEditorialCollections(lists: readonly WordListSummary[], language: string) {
  return lists.some(list => parseEntry(list, language) !== null);
}

export function catalogEntries(lists: readonly WordListSummary[], language: string) {
  const entries: CatalogEntry[] = [];
  for (const list of lists) {
    const entry = parseEntry(list, language);
    if (entry) entries.push(entry);
  }
  if (entries.length < 2) return entries;
  const byName = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  return entries.sort((a, b) =>
    a.badge.localeCompare(b.badge) || byName.compare(a.collection.name, b.collection.name),
  );
}

function fold(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function filterCatalog(
  entries: readonly CatalogEntry[],
  mode: CatalogMode,
  query: string,
  topicLabel: (topic: string) => string,
  featured?: ReadonlyMap<string, { subtitle?: string }>,
  skillLabel: (skill: string) => string = skill => skill,
) {
  const terms = fold(query.trim()).split(/[\s·]+/).filter(Boolean);
  return entries.filter(({ collection, topic, badge, exercise }) => {
    if ((topic === null) !== (mode === "knm")) return false;
    if (!terms.length) return true;
    const topicText = topic ? `${topic} ${topicLabel(topic)}` : "";
    const subtitle = featured?.get(collection.id)?.subtitle ?? "";
    const practice = exercise ? `${exercise.skill} ${skillLabel(exercise.skill)} ${exercise.task}` : "";
    const text = fold(`${collection.name} ${badge} ${topicText} ${subtitle} ${practice}`);
    return terms.every(term => text.includes(term));
  });
}

export function catalogGroups(
  entries: readonly CatalogEntry[],
  mode: "topics" | "levels",
  locale: string,
  topicLabel: (topic: string) => string,
) {
  const groups = new Map<string, CatalogEntry[]>();
  for (const entry of entries) {
    const key = mode === "levels" ? entry.badge : entry.topic;
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  return Array.from(groups, ([key, rows]) => ({
    key, rows, label: mode === "levels" ? key : topicLabel(key),
  })).sort((a, b) => collator.compare(a.label, b.label));
}
