import { parseDailyExerciseAllowance, type DailyExerciseAllowance } from "@/lib/training/dailyExerciseAllowance";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";

type Difficulty = { id: string; day: string; at: number; status: "miss" | "hint" };
export type Progress = {
  seen: Record<string, boolean>;
  difficult: Record<string, Difficulty>;
  replayed: Record<string, number>;
  turn: number;
  allowance?: DailyExerciseAllowance;
};

export function freshProgress(): Progress {
  return { seen: {}, difficult: {}, replayed: {}, turn: 0 };
}

export function dayKey(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function recordAnswer(
  progress: Progress,
  { id, key }: { id: string; key: string },
  status: "yes" | "miss" | "hint",
  retry: boolean,
  day = dayKey(),
): Progress {
  // A correction at the end of a round is practice only.
  if (retry) return progress;
  const turn = progress.turn + 1;
  const first = !Object.hasOwn(progress.seen, id);
  let difficult = progress.difficult;
  if (status !== "yes") {
    difficult = { ...difficult, [key]: { id, day, at: turn, status } };
  } else if (Object.hasOwn(difficult, key) && day > difficult[key].day) {
    difficult = { ...difficult };
    delete difficult[key];
  }
  return {
    ...(progress.allowance && { allowance: {
      ...progress.allowance,
      used: progress.allowance.used + 1,
      remaining: Math.max(0, progress.allowance.remaining - 1),
    }}),
    seen: first ? { ...progress.seen, [id]: status === "yes" } : progress.seen,
    replayed: first ? progress.replayed : { ...progress.replayed, [id]: turn },
    difficult,
    turn,
  };
}

export function packProgress(progress: Progress, ids: readonly string[]) {
  const unique = new Set(ids);
  let seen = 0,
    correct = 0;
  for (const id of unique) {
    if (!Object.hasOwn(progress.seen, id)) continue;
    seen++;
    if (progress.seen[id]) correct++;
  }
  return { seen, correct, total: unique.size };
}

export function nextRound(progress: Progress, ids: readonly string[], limit: number = defaultSessionLength): string[] {
  const unique = [...new Set(ids)];
  const size = Math.max(0, Math.floor(limit));
  const pending = unique.filter((id) => !Object.hasOwn(progress.seen, id));
  if (pending.length) return pending.slice(0, size);

  // The oldest replay starts the next ordered slice. A short tail ends a pass.
  const last = (id: string) => (Object.hasOwn(progress.replayed, id) ? progress.replayed[id] : 0);
  let start = 0;
  for (let i = 1; i < unique.length; i++) {
    if (last(unique[i]) < last(unique[start])) start = i;
  }
  return unique.slice(start, start + size);
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validDay(day: unknown): day is string {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

export function parseProgress(data: unknown): Progress | null {
  if (!isMap(data)) return null;
  const { seen, difficult, replayed, turn } = data;
  if (
    !isMap(seen) ||
    !isMap(difficult) ||
    !isMap(replayed) ||
    typeof turn !== "number" ||
    !Number.isSafeInteger(turn) ||
    turn < 0
  )
    return null;
  const validTurn = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= turn;
  const validId = (id: unknown) => typeof id === "string" && Object.hasOwn(seen, id);
  if (
    !Object.entries(seen).every(([id, value]) => id && typeof value === "boolean") ||
    !Object.entries(replayed).every(([id, at]) => validId(id) && validTurn(at)) ||
    !Object.entries(difficult).every(
      ([key, value]) =>
        key &&
        isMap(value) &&
        validId(value.id) &&
        validDay(value.day) &&
        validTurn(value.at) &&
        (value.status === "miss" || value.status === "hint"),
    )
  )
    return null;
  const result = { seen, difficult, replayed, turn } as Progress;
  if (data.allowance !== undefined) {
    try {
      result.allowance = parseDailyExerciseAllowance(data.allowance) ?? undefined;
    } catch { return null; }
  }
  return result;
}
