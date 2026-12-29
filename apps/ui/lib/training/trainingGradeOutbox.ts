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
const gradeLanes: TrainingGradeLane[] = ["ordinary", "idiom", "translation"];
type TrainingGradeRequest = PlatformOrdinaryActionRequest | IdiomExerciseActionRequest | TranslationExerciseActionRequest;
const storageKey = (userId: string, lane: TrainingGradeLane) =>
  `2000nl.training.pending-grade:${userId}${lane === "ordinary" ? "" : `:${lane}`}`;
const rejectionKey = (userId: string) => `2000nl.training.rejected-grade:${userId}`;

// A receipt may arrive after sign-out. Keep only its identity until the owner
// dismisses the notice, independently of the short replay history in each lane.
export function unreadGradeRejection(userId: string) {
  try { return localStorage.getItem(rejectionKey(userId)); } catch { return null; }
}

export function dismissGradeRejection(userId: string, id: string) {
  try {
    if (unreadGradeRejection(userId) === id) localStorage.removeItem(rejectionKey(userId));
  } catch { /* The in-memory notice can still be dismissed. */ }
}

const replacementLock = (userId: string) => `2000nl.training.replace-session:${userId}`;
const settledEvent = (key: string) => `${key}:settled`;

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
  const key = storageKey(userId, lane);
  window.addEventListener("storage", listener);
  window.addEventListener(settledEvent(key), onChange);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(settledEvent(key), onChange);
  };
}

export type TrainingGradePersistence = "saved" | "occupied" | "unavailable";

/** At most one grade in flight, plus a grade on its already displayed successor. */
export async function persistTrainingGrade(userId: string, grade: PendingTrainingGrade): Promise<TrainingGradePersistence> {
  const lane = grade.request.actionId === "review-exercise" ? grade.request.target.family : "ordinary";
  const key = storageKey(userId, lane);
  if (typeof navigator === "undefined" || !navigator.locks) return "unavailable";
  try {
    return await navigator.locks.request(replacementLock(userId), { mode: "shared", ifAvailable: true }, lock => {
      if (!lock) return "occupied";
      return navigator.locks.request(key, () => {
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
  { waitForDelivery = false, isCurrent = () => true }: {
    waitForDelivery?: boolean;
    isCurrent?: () => boolean;
  } = {},
) {
  const key = storageKey(userId, lane);
  if (typeof navigator === "undefined" || !navigator.locks) return;
  await navigator.locks.request(`${key}:delivery`, { ifAvailable: !waitForDelivery }, async lock => {
    if (!lock) return;
    for (let delivered = 0; delivered < 2; delivered++) {
      if (!isCurrent()) return;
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
        if (result.kind === "rejected") {
          try { localStorage.setItem(rejectionKey(userId), eventId(settled[settled.length - 1].grade)); }
          catch { /* Active observers still receive the rejection below. */ }
        }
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
      if (receipts.length && typeof window !== "undefined") {
        window.dispatchEvent(new Event(settledEvent(key)));
      }
      receipts.forEach(receipt => settle(receipt));
    }
  });
}

/** Mount for the authenticated account, across route and training changes. */
export function startTrainingGradeDelivery(
  userId: string,
  onRejected: (result: Extract<SettledGrade, { kind: "rejected" }>) => void,
) {
  let active = true;
  const retry = (lane: TrainingGradeLane) => {
    if (!active || !readPendingTrainingGrade(userId, lane)) return;
    void deliverPendingTrainingGrade(userId, () => {}, lane, {
      isCurrent: () => active,
    }).catch(() => undefined);
  };
  const flush = () => gradeLanes.forEach(retry);
  const unsubscribe = gradeLanes.map(lane => {
    let seen = new Set(readSettledTrainingGrade(userId, lane).map(result => eventId(result.grade)));
    return subscribeToTrainingGradeStorage(userId, () => {
      if (!active) return;
      const receipts = readSettledTrainingGrade(userId, lane);
      const previous = seen;
      seen = new Set(receipts.map(result => eventId(result.grade)));
      for (const result of receipts) {
        if (result.kind === "rejected" && !previous.has(eventId(result.grade))) onRejected(result);
      }
      retry(lane);
    }, lane);
  });
  window.addEventListener("online", flush);
  const timer = window.setInterval(flush, 3000);
  flush();
  return () => {
    active = false;
    window.removeEventListener("online", flush);
    window.clearInterval(timer);
    unsubscribe.forEach(stop => stop());
  };
}

/** Only settled receipts may be discarded, under the same cross-tab lock
 * used by grading. Never submit an answer as a side effect of clearing data. */
export async function withRemovableGradeHistory<T>(
  userId: string,
  work: (keys: string[]) => Promise<T>,
): Promise<T | "pending"> {
  const run = async () => {
    const keys = gradeLanes.map(lane => storageKey(userId, lane));
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      const stored = JSON.parse(raw);
      const settled = stored?.state === "settled" && stored.result && !("pending" in stored);
      if (!settled && !(Array.isArray(stored?.pending) && stored.pending.length === 0 && Array.isArray(stored.settled))) {
        return "pending" as const;
      }
    }
    return work([...keys, rejectionKey(userId)]);
  };
  // persistTrainingGrade never admits a new answer without Web Locks.
  if (!navigator.locks) return run();
  return navigator.locks.request(replacementLock(userId), { ifAvailable: true }, lock =>
    lock ? run() : "pending" as const);
}

/** Drain all families before sending a replacement Start. Durable grades cannot
 * enter the queues while the replacement request is in flight in this browser. */
export async function withTrainingGradeStartBarrier<T>(
  userId: string,
  isCurrent: () => boolean,
  start: (lockHeld: boolean) => Promise<T>,
): Promise<{ kind: "started"; value: T } | { kind: "blocked" } | { kind: "cancelled" }> {
  const hasPending = () => gradeLanes.some(lane => readPendingTrainingGrade(userId, lane));
  const startIfCurrent = async (lockHeld: boolean) => {
    if (!isCurrent()) return { kind: "cancelled" } as const;
    if (hasPending()) return { kind: "blocked" } as const;
    return { kind: "started", value: await start(lockHeld) } as const;
  };
  if (typeof navigator === "undefined" || !navigator.locks) return startIfCurrent(false);
  return navigator.locks.request(replacementLock(userId), { ifAvailable: true }, async lock => {
    if (!lock) return { kind: "blocked" };
    if (!isCurrent()) return { kind: "cancelled" };
    await Promise.all(gradeLanes.map(async lane => {
      if (!readPendingTrainingGrade(userId, lane)) return;
      await deliverPendingTrainingGrade(userId, () => {}, lane, { waitForDelivery: true, isCurrent });
    }));
    return startIfCurrent(true);
  });
}
