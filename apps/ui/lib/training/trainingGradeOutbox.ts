import {
  PlatformTrainingActionError,
  submitQueuedPlatformV2TrainingAction,
} from "@/lib/platform/platformV2TrainingActionClient";
import {
  promoteNextTrainingCard,
  type CurrentTrainingCardTarget,
} from "@/lib/platform/trainingCurrentCardClient";
import type { PlatformOrdinaryActionRequest } from "../../../../packages/shared/types/platformV2";

const storageKey = (userId: string) => `2000nl.training.pending-grade:${userId}`;
const eventId = (grade: PendingTrainingGrade) => grade.request.clientEventId;

export type PendingTrainingGrade = {
  request: PlatformOrdinaryActionRequest;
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

function readOutbox(userId: string): Outbox {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const uncommitted = unsettledStorageWrites.get(userId);
    if (uncommitted?.before === raw) return uncommitted.outbox;
    unsettledStorageWrites.delete(userId);
    return decode(raw);
  } catch {
    return unsettledStorageWrites.get(userId)?.outbox ?? decode(null);
  }
}

export function readPendingTrainingGrade(userId: string): PendingTrainingGrade | null {
  return readOutbox(userId).pending[0] ?? null;
}

export function hasPendingTrainingGrade(userId: string, sessionId: string, entryId: string, cardTypeId: string) {
  return readOutbox(userId).pending.some(({ request }) =>
    request.trainingSessionId === sessionId && request.target.entryId === entryId &&
    request.target.cardTypeId === cardTypeId);
}

export function readSettledTrainingGrade(userId: string) {
  return readOutbox(userId).settled;
}

export function subscribeToTrainingGradeStorage(userId: string, onChange: () => void) {
  const listener = (event: StorageEvent) => {
    if (event.key === storageKey(userId) || event.key === null) onChange();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export type TrainingGradePersistence = "saved" | "occupied" | "unavailable";

/** At most one grade in flight, plus a grade on its already displayed successor. */
export async function persistTrainingGrade(userId: string, grade: PendingTrainingGrade): Promise<TrainingGradePersistence> {
  if (typeof navigator === "undefined" || !navigator.locks) return "unavailable";
  try {
    return await navigator.locks.request(storageKey(userId), () => {
      const current = readOutbox(userId);
      const previous = current.pending[0];
      if (previous && (current.pending.length >= 2 ||
          grade.previousEventId !== eventId(previous) ||
          grade.request.trainingSessionId !== previous.request.trainingSessionId ||
          grade.request.target.entryId === previous.request.target.entryId &&
          grade.request.target.cardTypeId === previous.request.target.cardTypeId)) return "occupied";
      if (!previous && grade.previousEventId &&
          !current.settled.some(result => eventId(result.grade) === grade.previousEventId && result.kind === "accepted")) {
        return "occupied";
      }
      localStorage.setItem(storageKey(userId), JSON.stringify({ ...current, pending: [...current.pending, grade] }));
      unsettledStorageWrites.delete(userId);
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
    await submitQueuedPlatformV2TrainingAction(userId, grade.request, grade.transitionId);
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
) {
  if (typeof navigator === "undefined" || !navigator.locks) return;
  await navigator.locks.request(`${storageKey(userId)}:delivery`, { ifAvailable: true }, async lock => {
    if (!lock) return;
    for (let delivered = 0; delivered < 2; delivered++) {
      const grade = readPendingTrainingGrade(userId);
      if (!grade) return;
      const result = await submit(userId, grade);
      if (result.kind === "pending") {
        settle(result);
        return;
      }
      const receipts = await navigator.locks.request(storageKey(userId), () => {
        const current = readOutbox(userId);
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
          before = localStorage.getItem(storageKey(userId));
          localStorage.setItem(storageKey(userId), JSON.stringify(outbox));
          unsettledStorageWrites.delete(userId);
        } catch {
          // A receipt still settles the active UI. The older durable command
          // can recover the same server receipt by event ID after reload.
          unsettledStorageWrites.set(userId, { before, outbox });
        }
        return settled;
      });
      receipts.forEach(receipt => settle(receipt));
    }
  });
}
