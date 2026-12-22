/** A start found no candidates and left the current session untouched.
 * This is never a session snapshot or a grant of run authority. */
export type EmptyTrainingPlan = {
  runStatus: "empty";
  plannedTotal: 0;
};

export function isEmptyTrainingPlan(value: unknown): value is EmptyTrainingPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fields = Object.keys(value);
  const plan = value as Record<string, unknown>;
  return fields.length === 2 && fields.includes("runStatus") && fields.includes("plannedTotal") &&
    plan.runStatus === "empty" && plan.plannedTotal === 0;
}
