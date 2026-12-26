import { parseLibrarySelection } from "@/lib/platform/librarySearchScope";
import type { GameSelection } from "@/components/training/wordlist/libraryGameSelection";

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseScope(value: unknown): { selection: GameSelection; total: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const { groups, all, query, language, category, total } = body;
  const scope = parseLibrarySelection(value);
  if (!scope?.filters || !("dictionaryIds" in body) || language !== "nl" ||
    Object.keys(body).some(key => !["groups","all","query","language","category","dictionaryIds","filters","material","total"].includes(key)) ||
    typeof total !== "number" || !Number.isSafeInteger(total) || total < 1 ||
    typeof query !== "string" || query.length > 200 || (category !== "headwords" && category !== "browse") ||
    (category === "headwords") !== !!query.trim() ||
    typeof all !== "boolean" || !Array.isArray(groups) || groups.length > 200 ||
    (all ? groups.length >= total : !groups.length || groups.length > total) ||
    groups.some(id => typeof id !== "string" || !uuid.test(id)) ||
    new Set(groups.map(id => id.toLowerCase())).size !== groups.length) return null;
  return { total, selection: { ...scope, filters: scope.filters, groups, all, query: query.trim(), language, category } };
}
