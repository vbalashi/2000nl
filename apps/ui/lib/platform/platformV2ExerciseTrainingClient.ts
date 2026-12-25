import { dailyExerciseLimitReached, publishExerciseAllowanceChange } from "@/lib/training/dailyExerciseAllowance";
import { supabase } from "@/lib/supabaseClient";
import type { PlatformActionV2Request } from "../../../../packages/shared/types/platformV2";
import { readTrainingActionReceipt } from "./trainingActionReceipt";
import { platformFetchWithDeadline } from "./platformFetchWithTimeout";
import { PlatformTrainingActionError } from "./platformV2TrainingActionClient";
import { parseTrainingCardPermit } from "./trainingCurrentCardClient";

type ExerciseActionRequest = Extract<PlatformActionV2Request, { actionId: "review-exercise" }>;

export async function reserveExerciseSuccessor<Candidate extends { sessionId: string; targetId: string }>(
  family: ExerciseActionRequest["target"]["family"],
  userId: string,
  sessionId: string,
  currentTargetId: string,
  signal: AbortSignal,
  parseCandidate: (value: unknown) => Candidate | null,
) {
  const { data, error } = await supabase.rpc(`reserve_next_${family}_training_card_v1`, {
    p_user_id: userId,
    p_session_id: sessionId,
    p_current_target_id: currentTargetId,
  }).abortSignal(signal);
  if (error) throw error;
  if (data === null) return null;
  const candidate = parseCandidate(data?.candidate);
  if (!candidate || candidate.sessionId !== sessionId || candidate.targetId === currentTargetId ||
      !Number.isSafeInteger(data?.sourceVersion) || data.sourceVersion < 1) {
    throw new Error("invalid_training_exercise_reservation");
  }
  return { candidate, permit: parseTrainingCardPermit(data), sourceVersion: Number(data.sourceVersion) };
}

export async function submitTrainingExerciseRequest(request: ExerciseActionRequest, userId?: string): Promise<unknown> {
  const { response, payload } = await readTrainingActionReceipt(
    userId,
    (headers, signal) => platformFetchWithDeadline("/api/platform/v2/actions", {
      method: "POST",
      signal,
      credentials: "same-origin",
      cache: "no-store",
      headers: { ...Object.fromEntries(new Headers(headers).entries()), "x-platform-action-attempt": "1" },
      body: JSON.stringify(request),
    }),
    (headers, signal) => platformFetchWithDeadline("/api/platform/v2/actions/reconcile", {
      method: "POST",
      signal,
      credentials: "same-origin",
      cache: "no-store",
      headers,
      body: JSON.stringify({ clientEventId: request.clientEventId, actionFamily: request.target.family }),
    }),
    response => response.json().catch(() => null),
  );
  if (!response.ok) {
    if (payload?.error === dailyExerciseLimitReached) {
      publishExerciseAllowanceChange({ userId, eventId: request.clientEventId, exhausted: true });
    }
    throw new PlatformTrainingActionError(
      typeof payload?.error === "string" && payload.error.length ? payload.error : `${request.target.family}_exercise_action_failed`,
      response.status,
    );
  }
  publishExerciseAllowanceChange({ userId, eventId: request.clientEventId, exhausted: false });
  return payload;
}
