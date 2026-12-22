import { isKnownMeaning as known } from "@/components/words/types";
import { createHash } from "node:crypto";
import { previewArtUrl, type Preview } from "@/lib/preview";
import type { DirectionState, WordEntry, WordGoal, WordLevel, WordPage, WordPoint, WordSummary, WordTopic } from "@/components/words/types";
import type { MessageCatalog } from "@/lib/i18n/catalog";

type GoalCopy = MessageCatalog["features"]["wordProgress"]["goals"];

type Cover = Pick<Preview, "listId" | "title" | "subtitle" | "level"> & Partial<Pick<Preview, "slug" | "version">>;
type Scope = { language: string; locale: string; goal: string | null; map: boolean; coverage: boolean; history: boolean; topic: string | null; entry: string | null };
type Meaning = WordPoint & { lists: string[]; word?: string; definition?: string };
type Topic = { info: WordTopic; level?: string; rows: Meaning[] };
type Goal = { info: WordGoal; topics: Topic[]; rows: Meaning[] };
const cefrLevels = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;


const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const direction = (value: unknown): value is DirectionState =>
  value === 0 || value === 1 || value === 2 || value === 3;
const point = ({ id, direct, reverse }: Meaning): WordPoint => ({ id, direct, reverse });

export function wordProgressScope(params: URLSearchParams): Scope | null {
  const language = params.get("language");
  const locale = params.get("locale") ?? "en";
  const goal = params.get("goal");
  const topic = params.get("topic");
  const entry = params.get("entry");
  const view = params.get("view");
  if ([...params.keys()].some(key => !["language", "locale", "goal", "view", "topic", "entry"].includes(key) || params.getAll(key).length !== 1)
    || !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(locale)
    || !language || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)
    || (goal !== null && !/^[a-zA-Z0-9_-]{1,48}$/.test(goal))
    || (view !== null && view !== "map" && !(view === "coverage" && topic && !entry && !goal) && !(view === "history" && entry))
    || (topic !== null && (!uuid(topic) || (!entry && view !== "map" && view !== "coverage")))
    || (entry !== null && !uuid(entry))) return null;

  return { language, locale, goal, map: view === "map", coverage: view === "coverage", history: view === "history", topic, entry };
}

// Only the authenticated RPC determines membership. A preview supplies presentation
// and order, never access, counts or knowledge. Invalid data must not look like 0%.
function indexMeanings(data: unknown, covers: Cover[]) {
  if (!Array.isArray(data)) throw new Error("invalid_word_progress");
  const meanings = new Map<string, Meaning>();
  const topics = new Map<string, Topic>();
  for (const { listId: id, title, subtitle, level, slug, version } of covers) {
    const thumbnail = slug && version ? previewArtUrl({ slug, version }) : undefined;
    topics.set(id, {
      info: { id, title, subtitle, ...(slug ? { slug } : {}), ...(thumbnail ? { thumbnail } : {}), personal: false, total: 0, known: 0 },
      level, rows: [],
    });
  }

  for (const row of data) {
    if (!row || !uuid(row.id) || meanings.has(row.id) || !direction(row.direct) || !direction(row.reverse)
      || !Array.isArray(row.lists) || !row.lists.length || !row.lists.every(uuid) || !Array.isArray(row.personalLists))
      throw new Error("invalid_word_progress_row");

    const personal = new Set<string>();
    for (const list of row.personalLists) {
      if (!list || !uuid(list.id) || typeof list.name !== "string" || !list.name.trim() || !row.lists.includes(list.id))
        throw new Error("invalid_personal_list");
      const existing = topics.get(list.id);
      if (existing && (!existing.info.personal || existing.info.title !== list.name)) throw new Error("conflicting_list");
      if (!existing) topics.set(list.id, {
        info: { id: list.id, title: list.name, personal: true, known: 0, total: 0 }, rows: [],
      });
      personal.add(list.id);
    }

    const meaning: Meaning = { ...point(row), lists: [...new Set<string>(row.lists)], word: row.word, definition: row.definition };
    meanings.set(meaning.id, meaning);
    for (const id of meaning.lists) {
      const topic = topics.get(id);
      if (!topic || topic.info.personal !== personal.has(id)) throw new Error("unknown_list");
      topic.rows.push(meaning);
      topic.info.total++;
      if (known(meaning)) topic.info.known++;
    }
  }

  function detail(row: Meaning): WordEntry {
    if (typeof row.word !== "string" || !row.word.trim() || typeof row.definition !== "string")
      throw new Error("invalid_word_detail");
    const themes: WordEntry["topics"] = [];
    const collections: string[] = [];
    for (const id of row.lists) {
      const { personal, title, slug, thumbnail } = topics.get(id)!.info;
      if (personal) collections.push(title);
      else themes.push({ id, title, ...(slug ? { slug } : {}), ...(thumbnail ? { thumbnail } : {}) });
    }
    return { ...point(row), word: row.word, definition: row.definition, topics: themes,
      ...(collections.length ? { collections } : {}) };
  }
  return { meanings, detail, topics: [...topics.values()].filter(topic => topic.rows.length > 0) };
}

/** Count each authorized meaning once, whether one or both directions were
 * studied or manually marked known. The map's stricter star count stays separate. */
export function topicCoverage(data: unknown, covers: Cover[], topicId: string) {
  const topic = indexMeanings(data, covers).topics.find(item => item.info.id === topicId);
  if (!topic) return null;
  const { id, known, total } = topic.info;
  const started = topic.rows.filter(row => row.direct > 0 || row.reverse > 0).length;
  return { id, started, known, total };
}

function countMeanings(topics: Topic[]) {
  // The index owns exactly one object per entry_id even when it occurs in several lists.
  const rows = [...new Set(topics.flatMap(topic => topic.rows))];
  return { rows, known: rows.filter(known).length, total: rows.length };
}

function wordGoals(topics: Topic[], copy: GoalCopy) {
  const goals: Goal[] = [];
  const editorial = topics.filter(topic => !topic.info.personal);
  const personal = topics.filter(topic => topic.info.personal)
    .sort((a, b) => a.info.title.localeCompare(b.info.title) || a.info.id.localeCompare(b.info.id));

  function add(key: string, label: string, section: string, members: Topic[]) {
    if (!members.length) return;
    const { rows, known, total } = countMeanings(members);
    goals.push({ info: { key, label, section, known, total }, topics: members, rows });
  }

  const levels = cefrLevels.filter(level => editorial.some(topic => topic.level === level));
  for (const [index, level] of levels.entries()) {
    const included: readonly string[] = levels.slice(0, index + 1);
    add("u" + level, (level === "A1" ? copy.level : copy.upTo) + " " + level, copy.program,
      editorial.filter(topic => topic.level && included.includes(topic.level)));
  }
  add("knm", copy.knm, copy.program, editorial.filter(topic => topic.level === "KNM"));
  add("all", copy.all, copy.program, editorial);
  for (const level of levels.filter(level => level !== "A1")) {
    add(level, copy.only + " " + level, copy.separate, editorial.filter(topic => topic.level === level));
  }
  add("personal", copy.personal, copy.collections, personal);
  if (personal.length && editorial.length) add("combined", copy.combined, copy.collections, [...personal, ...editorial]);
  return goals;
}

function wordLevels(goal: Goal, goals: Goal[], copy: GoalCopy): WordLevel[] {
  const levelGoals = [
    ...cefrLevels.map(key => ({ key, label: copy.levelNames[key], goalKey: key === "A1" ? "uA1" : key })),
    { key: "KNM", label: copy.levelNames.KNM, goalKey: "knm" },
    { key: "personal", label: copy.personal, goalKey: "personal" },
  ];
  const levels: WordLevel[] = [];
  for (const { key, label, goalKey } of levelGoals) {
    const level = goals.find(item => item.info.key === goalKey);
    if (!level) continue;
    const members = new Set(level.topics);
    const topics = goal.topics.filter(topic => members.has(topic));
    if (!topics.length) continue;
    const { known, total } = topics.length === level.topics.length ? level.info : countMeanings(topics);
    levels.push({ key, label, known, total, topicIds: topics.map(topic => topic.info.id) });
  }
  return levels;
}

// Display order can change between the overview and a topic. Only compare results
// across an unchanged language, goal and accessible set of memberships.
function version(language: string, goal: Goal) {
  const members = goal.topics.map(topic => [topic.info.id, topic.rows.map(row => row.id).sort()] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify([language, goal.info.key, members])).digest("hex");
}

export function wordProgress(data: unknown, covers: Cover[], scope: Scope, copy: GoalCopy): WordSummary | WordPage | WordEntry | null {
  const { meanings, detail, topics } = indexMeanings(data, covers);
  if (scope.entry) {
    const row = meanings.get(scope.entry);
    return row && (!scope.topic || row.lists.includes(scope.topic)) ? detail(row) : null;
  }

  const goals = wordGoals(topics, copy);
  // A direct topic link without a goal opens its first available program.
  // Never switch an explicitly selected goal to accommodate an unrelated topic.
  const goal = scope.topic && !scope.goal
    ? goals.find(item => item.topics.some(topic => topic.info.id === scope.topic))
    : goals.find(item => item.info.key === scope.goal) ?? goals[0];
  if (!goal) return null;
  const summary = { goal: goal.info, version: version(scope.language, goal) };
  if (!scope.map) return summary;
  const topic = goal.topics.find(item => item.info.id === scope.topic);
  if (scope.topic && !topic) return null;
  return {
    ...summary,
    goals: goals.map(item => item.info),
    topics: goal.topics.map(item => item.info),
    levels: wordLevels(goal, goals, copy),
    points: (topic ?? goal).rows.map(point),
    ...(topic ? { topic: topic.info, entries: topic.rows.map(detail) } : {}),
  };
}
