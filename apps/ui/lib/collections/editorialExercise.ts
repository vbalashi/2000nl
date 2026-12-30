import type { WordListSummary } from "@/lib/types";

/** Curated descriptions remain readable by clients without exercise support.
 * Heading and two plain-text paragraphs, separated by blank lines.
 */
export function parseEditorialExercise(description?: string | null) {
  if (!description || description.length > 4096) return null;
  const paragraphs = description.trim().replace(/\r\n/g, "\n").split(/\n[ \t]*\n/);
  if (paragraphs.length !== 3) return null;
  const [heading, task, check] = paragraphs.map(value => value.trim());
  const match = /^([ABC][12]) *· *([^·\n\r]+) *· *(Writing|Reading|Listening|Speaking)$/.exec(heading);
  if (!match || !match[2].trim() || !task || !check) return null;
  return { level: match[1], goal: match[2].trim(), skill: match[3], task, check };
}

export type Exercise = NonNullable<ReturnType<typeof parseEditorialExercise>>;

export function trainingListOption(list: WordListSummary) {
  const exercise = list.type === "curated" && !list.is_starter
    ? parseEditorialExercise(list.description) : null;
  return {
    value: `${list.type}:${list.id}`,
    label: list.name,
    ...(exercise && { exercise }),
    ...(list.ownership && { ownership: list.ownership }),
    ...(list.ownership === "received" && list.available_item_count === 0 && { disabled: true }),
  };
}
