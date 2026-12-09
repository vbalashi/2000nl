import {
  PlatformTrainingActionError,
  submitQueuedPlatformV2TrainingAction,
} from "@/lib/platform/platformV2TrainingActionClient";
import {
  promoteNextTrainingCard,
  type CurrentTrainingCardTarget,
} from "@/lib/platform/trainingCurrentCardClient";
import type { PlatformOrdinaryActionRequest } from "../../../../packages/shared/types/platformV2";

import { submitIdiomExerciseAction, type IdiomExerciseActionRequest } from "@/lib/platform/platformV2IdiomExerciseClient";

import { submitTranslationExerciseAction, type TranslationExerciseActionRequest } from "@/lib/platform/platformV2TranslationExerciseClient";

export type TrainingGradeLane = "ordinary" | "idiom" | "translation";
type TrainingGradeRequest = PlatformOrdinaryActionRequest | IdiomExerciseActionRequest | TranslationExerciseActionRequest;
const storageKey = (userId: string, lane: TrainingGradeLane) =>
  `2000nl.training.pending-grade:${userId}${lane === "ordinary" ? "" : `:${lane}`}`;

export function trainingGradeTargetKey(request: TrainingGradeRequest) {
  return request.actionId === "review-exercise"
    ? request.target.targetId
    : `${request.target.entryId}:${request.target.cardTypeId}`;
}
const eventId = (grade: PendingTrainingGrade) => grade.request.clientEventId;

export type PendingTrainingGrade = {
  request: TrainingGradeRequest;
  transitionId: string;
  previousEventId?: string;
  reservation?: { target: CurrentTrainingCardTarget; permitId: string };
};

export type TrainingGradeDelivery =
  | { kind: "accepted"; grade: PendingTrainingGrade }
  | { kind: "pending"; grade: PendingTrainingGrade }
  | { kind: "rejected"; grade: PendingTrainingGrade; code: string };

type SettledGrade = Exclude<TrainingGradeDelivery, { kind: "pending" }>;
type Outbox = { pending: PendingTrainingGrade[]; settled: SettledGrade[] };
type PreviousOutbox = { state: "pending"; grade: PendingTrainingGrade } |
  { state: "settled"; result: SettledGrade };
const unsettledStorageWrites = new Map<string, { before: string | null; outbox: Outbox }>();

function decode(raw: string | null): Outbox {
  try {
    const value = raw ? JSON.parse(raw) as Outbox | PreviousOutbox : null;
    if (value && "pending" in value && Array.isArray(value.pending) && Array.isArray(value.settled)) return value;
    if (value && "state" in value) {
      return value.state === "pending"
        ? { pending: [value.grade], settled: [] }
        : { pending: [], settled: [value.result] };
    }
  } catch { /* Invalid local state cannot authorize delivery. */ }
  return { pending: [], settled: [] };
}

function readOutbox(userId: string, lane: TrainingGradeLane): Outbox {
  const key = storageKey(userId, lane);
  try {
    const raw = localStorage.getItem(key);
    const uncommitted = unsettledStorageWrites.get(key);
    if (uncommitted?.before === raw) return uncommitted.outbox;
    unsettledStorageWrites.delete(key);
    return decode(raw);
  } catch {
    return unsettledStorageWrites.get(key)?.outbox ?? decode(null);
  }
}

export function readPendingTrainingGrade(userId: string, lane: TrainingGradeLane = "ordinary"): PendingTrainingGrade | null {
  return readOutbox(userId, lane).pending[0] ?? null;
}

export function hasPendingTrainingGrade(userId: string, sessionId: string, entryId: string, cardTypeId: string) {
  return readOutbox(userId, "ordinary").pending.some(({ request }) =>
    request.trainingSessionId === sessionId && trainingGradeTargetKey(request) === `${entryId}:${cardTypeId}`);
}

export function readSettledTrainingGrade(userId: string, lane: TrainingGradeLane = "ordinary") {
  return readOutbox(userId, lane).settled;
}

export function subscribeToTrainingGradeStorage(userId: string, onChange: () => void, lane: TrainingGradeLane = "ordinary") {
  const listener = (event: StorageEvent) => {
    if (event.key === storageKey(userId, lane) || event.key === null) onChange();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export type TrainingGradePersistence = "saved" | "occupied" | "unavailable";

/** At most one grade in flight, plus a grade on its already displayed successor. */
export async function persistTrainingGrade(userId: string, grade: PendingTrainingGrade): Promise<TrainingGradePersistence> {
  const lane = grade.request.actionId === "review-exercise" ? grade.request.target.family : "ordinary";
  const key = storageKey(userId, lane);
  if (typeof navigator === "undefined" || !navigator.locks) return "unavailable";
  try {
    return await navigator.locks.request(key, () => {
      const current = readOutbox(userId, lane);
      const previous = current.pending[0];
      if (previous && (current.pending.length >= 2 ||
          grade.previousEventId !== eventId(previous) ||
          grade.request.trainingSessionId !== previous.request.trainingSessionId ||
          trainingGradeTargetKey(grade.request) === trainingGradeTargetKey(previous.request))) return "occupied";
      if (!previous && grade.previousEventId &&
          !current.settled.some(result => eventId(result.grade) === grade.previousEventId && result.kind === "accepted")) {
        return "occupied";
      }
      localStorage.setItem(key, JSON.stringify({ ...current, pending: [...current.pending, grade] }));
      unsettledStorageWrites.delete(key);
      return "saved";
    });
  } catch {
    return "unavailable";
  }
}

async function submit(userId: string, grade: PendingTrainingGrade): Promise<TrainingGradeDelivery> {
  try {
    if (grade.reservation) {
      // The visible renderer can promote too. The server uses the same ID for
      // both requests. Even if promotion fails, submission can replay an
      // already accepted receipt or use ordinary current access.
      await promoteNextTrainingCard(userId, grade.reservation.target, grade.reservation.permitId).catch(() => undefined);
    }
    const { request } = grade;
    if (request.actionId === "review-exercise") {
      const { target } = request;
      if (target.family === "idiom") await submitIdiomExerciseAction({ ...request, target }, userId);
      else await submitTranslationExerciseAction({ ...request, target }, userId);
    } else {
      await submitQueuedPlatformV2TrainingAction(userId, request, grade.transitionId);
    }
    return { kind: "accepted", grade };
  } catch (error) {
    if (error instanceof PlatformTrainingActionError &&
        [400, 403, 404, 409, 422].includes(error.status) && error.message !== "action_receipt_not_found") {
      return { kind: "rejected", grade, code: error.message };
    }
    return { kind: "pending", grade };
  }
}

export async function deliverPendingTrainingGrade(
  userId: string,
  settle: (result: TrainingGradeDelivery) => void,
  lane: TrainingGradeLane = "ordinary",
) {
  const key = storageKey(userId, lane);
  if (typeof navigator === "undefined" || !navigator.locks) return;
  await navigator.locks.request(`${key}:delivery`, { ifAvailable: true }, async lock => {
    if (!lock) return;
    for (let delivered = 0; delivered < 2; delivered++) {
      const grade = readPendingTrainingGrade(userId, lane);
      if (!grade) return;
      const result = await submit(userId, grade);
      if (result.kind === "pending") {
        settle(result);
        return;
      }
      const receipts = await navigator.locks.request(key, () => {
        const current = readOutbox(userId, lane);
        if (current.pending[0]?.request.clientEventId !== eventId(grade)) return [];
        const pending = current.pending.slice(1);
        const invalidated = result.kind === "rejected"
          ? pending.filter(item => item.previousEventId === eventId(grade)) : [];
        const settled: SettledGrade[] = [result, ...invalidated.map(item => ({
          kind: "rejected" as const, grade: item,
          code: result.kind === "rejected" && result.code === "training_session_superseded"
            ? result.code : "training_session_member_not_available",
        }))];
        const outbox = {
          pending: pending.filter(item => !invalidated.includes(item)),
          settled: [...current.settled, ...settled].slice(-2),
        };
        let before: string | null = null;
        try {
          before = localStorage.getItem(key);
          localStorage.setItem(key, JSON.stringify(outbox));
          unsettledStorageWrites.delete(key);
        } catch {
          // A receipt still settles the active UI. The older durable command
          // can recover the same server receipt by event ID after reload.
          unsettledStorageWrites.set(key, { before, outbox });
        }
        return settled;
      });
      receipts.forEach(receipt => settle(receipt));
    }
  });
}
