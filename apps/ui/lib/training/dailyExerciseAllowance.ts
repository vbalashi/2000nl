export const dailyExerciseLimitReached = "daily_exercise_limit_reached";

export type DailyExerciseAllowance = {
  limit: number;
  remaining: number;
  used: number;
  resetsAt: string;
};

export function parseDailyExerciseAllowance(value: unknown): DailyExerciseAllowance | null {
  if (value === null) return null;
  const allowance = value as Partial<DailyExerciseAllowance> | undefined;
  if (!allowance || typeof allowance.resetsAt !== "string" ||
      !Number.isFinite(Date.parse(allowance.resetsAt)) ||
      typeof allowance.limit !== "number" || !Number.isSafeInteger(allowance.limit) || allowance.limit < 0 ||
      typeof allowance.used !== "number" || !Number.isSafeInteger(allowance.used) || allowance.used < 0 ||
      allowance.remaining !== Math.max(0, allowance.limit - allowance.used)) {
    throw new Error("invalid_daily_exercise_allowance");
  }
  return { limit: allowance.limit, remaining: allowance.remaining, used: allowance.used, resetsAt: allowance.resetsAt };
}

type ExerciseAllowanceChange = { userId?: string; eventId: string; exhausted: boolean };
const changeEvent = "2000nl:daily-exercise-allowance-changed";

export function publishExerciseAllowanceChange(change: ExerciseAllowanceChange) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(changeEvent, { detail: change }));
}

export function subscribeExerciseAllowanceChanges(callback: (change: ExerciseAllowanceChange) => void) {
  const listener = (event: Event) => callback((event as CustomEvent<ExerciseAllowanceChange>).detail);
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}
