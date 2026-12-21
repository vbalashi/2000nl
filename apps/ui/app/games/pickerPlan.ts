/** Reserve different question keys for all requested game types when possible. */
export function reserveGames(queues: readonly string[][], questionKey: (id: string) => string) {
  const claimed = new Map<string, { game: number; id: string }>();

  function reserve(game: number, visited: Set<string>): boolean {
    for (const id of queues[game]) {
      const key = questionKey(id);
      if (visited.has(key)) continue;
      visited.add(key);
      const owner = claimed.get(key);
      if (!owner || reserve(owner.game, visited)) {
        claimed.set(key, { game, id });
        return true;
      }
    }
    return false;
  }

  const conflicts = queues.flatMap((_, game) => reserve(game, new Set()) ? [] : [game]);
  const ids = [...claimed.values()].sort((a, b) => a.game - b.game).map(({ id }) => id);
  return { ids, conflicts };
}

/** An empty filter lets the planner mix every applicable exercise. */
export function toggleGameChoice(selected: readonly string[], id: string, available: readonly string[]) {
  const active = selected.filter(key => available.includes(key));
  return active.includes(id) ? active.filter(key => key !== id) : [...active, id];
}
