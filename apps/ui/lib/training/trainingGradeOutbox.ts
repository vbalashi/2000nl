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

type StoredGrade = { state: "pending"; grade: PendingTrainingGrade } |
  { state: "settled"; result: Exclude<TrainingGradeDelivery, { kind: "pending" }> };

function readStoredGrade(userId: string): StoredGrade | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    return raw ? JSON.parse(raw) as StoredGrade : null;
  } catch {
    return null;
  }
}

export function readPendingTrainingGrade(userId: string): PendingTrainingGrade | null {
  const item = readStoredGrade(userId);
  return item?.state === "pending" ? item.grade : null;
}

export function readSettledTrainingGrade(userId: string) {
  const item = readStoredGrade(userId);
  return item?.state === "settled" ? item.result : null;
}

export function subscribeToTrainingGradeStorage(
  userId: string,
  onSettled: (result: Exclude<TrainingGradeDelivery, { kind: "pending" }>) => void,
) {
  const listener = (event: StorageEvent) => {
    if (event.key !== storageKey(userId) || !event.newValue) return;
    try {
      const item = JSON.parse(event.newValue) as StoredGrade;
      if (item.state === "settled") onSettled(item.result);
    } catch { /* An invalid local record cannot settle a grade. */ }
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/** Publish a speculative successor only after this local write succeeds. */
export async function persistTrainingGrade(userId: string, grade: PendingTrainingGrade) {
  if (typeof navigator === "undefined" || !navigator.locks) return false;
  try {
    return await navigator.locks.request(storageKey(userId), { ifAvailable: true }, lock => {
      if (!lock || readPendingTrainingGrade(userId)) return false;
      const item: StoredGrade = { state: "pending", grade };
      localStorage.setItem(storageKey(userId), JSON.stringify(item));
      return true;
    });
  } catch {
    return false;
  }
}

export type TrainingGradeDelivery =
  | { kind: "accepted"; grade: PendingTrainingGrade }
  | { kind: "pending"; grade: PendingTrainingGrade }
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
    if (result.kind !== "pending") {
      // A retry can settle in another tab. Keep its event ID and outcome until
      // the next local command so resumed tabs can observe the same receipt.
      const item: StoredGrade = { state: "settled", result };
      localStorage.setItem(storageKey(userId), JSON.stringify(item));
    }
    settle(result);
  });
}
