import type { MeaningDirection } from "../../../../packages/shared/types/trainingKnownChoice";
import type { WordsBulkRequest } from "./wordsBulkClient";

export type WordsKnownDirection = MeaningDirection;
export type WordsKnownAction = "mark" | "remove";
export type WordsKnownRequest = Omit<WordsBulkRequest, "listId"> & {
  action: WordsKnownAction;
  directions: WordsKnownDirection[];
};

type WordsKnownCounts = {
  articleCount: number;
  meaningCount: number;
  changedMeaningCount: number;
  changedDirectionCount: number;
  knownBefore: number;
  knownAfter: number;
  protectedDirectionCount: number;
};
export type WordsKnownPreview = WordsKnownCounts & {
  planId: string;
  status: "preview";
  knownInDirection: number;
};
export type WordsKnownReceipt =
  | { planId: string; status: "pending" | "expired" | "unknown" }
  | (WordsKnownCounts & { planId: string; status: "committed" | "undone" });

export type MeaningKnowledge = { id: string; learningId: string; known: boolean };
export const knowledgeBatchSize = 500;

export const isLibraryId = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

export const isLibraryLanguage = (language: unknown): language is string =>
  typeof language === "string" && language.length <= 35 && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(language);

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

// Return only aggregate facts. In particular, never forward a service RPC's
// private plan, per-card versions or entry identities to the browser.
export function parseWordsKnownResult(value: unknown): WordsKnownPreview | WordsKnownReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const {
    status, planId, articleCount, meaningCount, changedMeaningCount, changedDirectionCount,
    knownBefore, knownAfter, protectedDirectionCount, knownInDirection,
  } = value as Record<string, unknown>;
  if (!isLibraryId(planId)) return null;
  if (status === "pending" || status === "expired" || status === "unknown") return { status, planId };
  if (!count(articleCount) || !count(meaningCount) || !count(changedMeaningCount) ||
      !count(changedDirectionCount) || !count(knownBefore) || !count(knownAfter) || !count(protectedDirectionCount) ||
      changedMeaningCount > meaningCount || changedDirectionCount < changedMeaningCount ||
      changedDirectionCount > changedMeaningCount * 2 || knownBefore > meaningCount || knownAfter > meaningCount ||
      protectedDirectionCount > meaningCount * 2) return null;
  const counts = { articleCount, meaningCount, changedMeaningCount, changedDirectionCount,
    knownBefore, knownAfter, protectedDirectionCount };
  if (status === "committed" || status === "undone") return { status, planId, ...counts };
  if (status !== "preview" || !count(knownInDirection) || knownInDirection < knownBefore ||
      knownInDirection > meaningCount) return null;
  return { status, planId, ...counts, knownInDirection };
}

export function parseMeaningKnowledge(value: unknown, requested: readonly string[]): MeaningKnowledge[] | null {
  if (!Array.isArray(value) || value.length > requested.length) return null;
  const remaining = new Set(requested);
  const rows: MeaningKnowledge[] = [];
  for (const row of value) {
    if (!row || !isLibraryId(row.id) || !remaining.delete(row.id) ||
        !isLibraryId(row.learningId) || typeof row.known !== "boolean") return null;
    rows.push({ id: row.id, learningId: row.learningId, known: row.known });
  }
  return rows;
}
