// Word in context uses one reverse card per eligible meaning. A Learn action
// takes it out of "new" immediately, before it counts as a scheduled review.
export function contextProgress(total: number | undefined, cards: number | undefined, fresh: number | null) {
  if (!total || cards !== total || fresh === null || fresh < 0 || fresh > total) return;
  return { started: total - fresh, total };
}
