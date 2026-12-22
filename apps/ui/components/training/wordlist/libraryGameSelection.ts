import type { WordsBulkRequest } from "@/lib/platform/wordsBulkClient";

export type GameSelection = Omit<WordsBulkRequest, "listId">;
export type GameScope = { total: number; articleCount: number; meaningCount: number; entryIds: string[] };

export function scopeMatchesSelection(
  value: unknown, selection: GameSelection, total: number,
): value is GameScope {
  const count = selection.all ? total - selection.groups.length : selection.groups.length;
  const scope = value as GameScope | null;
  return !!scope && count > 0 && scope.total === total && scope.articleCount === count &&
    Number.isSafeInteger(scope.meaningCount) && scope.meaningCount >= count &&
    Array.isArray(scope.entryIds) && scope.entryIds.length <= scope.meaningCount &&
    scope.entryIds.every(id => typeof id === "string");
}
