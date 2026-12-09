import {
  PlatformTrainingActionError,
  submitQueuedPlatformV2TrainingAction,
} from "@/lib/platform/platformV2TrainingActionClient";
import type { PlatformOrdinaryActionRequest } from "../../../../packages/shared/types/platformV2";

const storageKey = (userId: string) => `2000nl.training.pending-grade:${userId}`;

export type PendingTrainingGrade = {
  request: PlatformOrdinaryActionRequest;
  transitionId: string;
};

export function readPendingTrainingGrade(userId: string): PendingTrainingGrade | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const value = JSON.parse(raw) as PendingTrainingGrade;
    return value.request?.trainingSessionId && value.request.clientEventId
      ? value : null;
  } catch {
    return null;
  }
}

/** Publish a speculative successor only after this local write succeeds. */
export async function persistTrainingGrade(userId: string, grade: PendingTrainingGrade) {
  if (typeof navigator === "undefined" || !navigator.locks) return false;
  try {
    return await navigator.locks.request(storageKey(userId), { ifAvailable: true }, lock => {
      if (!lock || localStorage.getItem(storageKey(userId))) return false;
      localStorage.setItem(storageKey(userId), JSON.stringify(grade));
      return true;
    });
  } catch {
    return false;
  }
}

export type TrainingGradeDelivery =
  | { kind: "accepted" | "pending"; grade: PendingTrainingGrade }
  | { kind: "rejected"; grade: PendingTrainingGrade; code: string };

export async function deliverPendingTrainingGrade(
  userId: string,
  settle: (result: TrainingGradeDelivery) => void,
) {
  if (typeof navigator === "undefined" || !navigator.locks) return;
  await navigator.locks.request(storageKey(userId), { ifAvailable: true }, async lock => {
    const grade = lock && readPendingTrainingGrade(userId);
    if (!grade) return;
    let result: TrainingGradeDelivery;
    try {
      await submitQueuedPlatformV2TrainingAction(userId, grade.request, grade.transitionId);
      result = { kind: "accepted", grade };
    } catch (error) {
      if (error instanceof PlatformTrainingActionError &&
        [400, 403, 404, 409, 422].includes(error.status) && error.message !== "action_receipt_not_found") {
        result = { kind: "rejected", grade, code: error.message };
      } else {
        result = { kind: "pending", grade };
      }
    }
    if (result.kind !== "pending") localStorage.removeItem(storageKey(userId));
    settle(result);
  });
}
