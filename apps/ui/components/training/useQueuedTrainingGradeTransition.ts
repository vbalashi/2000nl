"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  deliverPendingTrainingGrade,
  persistTrainingGrade,
  readPendingTrainingGrade,
  readSettledTrainingGrade,
  subscribeToTrainingGradeStorage,
  trainingGradeTargetKey,
  type TrainingGradeLane,
  type PendingTrainingGrade,
  type TrainingGradeDelivery,
} from "@/lib/training/trainingGradeOutbox";

type Receipt = Exclude<TrainingGradeDelivery, { kind: "pending" }>;

type Successor<Advance> = {
  advance: Advance;
  isCurrent: () => boolean;
  present: () => void;
};

type QueueGrade<Advance> = {
  cardKey: string;
  canQueueCurrent: boolean;
  queueWithoutSuccessor?: boolean;
  reservation: PendingTrainingGrade["reservation"];
  prepareSuccessor: () => Successor<Advance> | null;
  createGrade: () => Omit<PendingTrainingGrade, "previousEventId" | "reservation">;
};

/** Owns the ordering of durable grade, early display, and authoritative receipt. */
export function useQueuedTrainingGradeTransition<Advance>({
  userId,
  sessionId,
  enabled,
  lane = "ordinary",
  onReceipt,
}: {
  userId: string;
  sessionId?: string | null;
  enabled: boolean;
  lane?: TrainingGradeLane;
  onReceipt: (receipt: Receipt, advance: Advance | null) => void;
}) {
  const account = useRef<string | null>(null);
  const presenting = useRef<{ eventId: string; advance: Advance } | null>(null);
  const saving = useRef(false);
  const observed = useRef(new Set<string>());
  const [, refreshOutbox] = useState(0);

  useLayoutEffect(() => {
    account.current = userId;
    return () => { account.current = null; };
  }, [userId]);

  const resetPresentation = useCallback(() => {
    presenting.current = null;
  }, []);

  const settle = useRef<(result: TrainingGradeDelivery) => void>(() => {});
  useLayoutEffect(() => {
    settle.current = (result) => {
      if (result.kind === "pending") return;
      const { request } = result.grade;
      if (!sessionId || request.trainingSessionId !== sessionId) return;
      const seen = observed.current;
      if (seen.has(request.clientEventId)) return;
      seen.add(request.clientEventId);
      if (seen.size > 256) seen.delete(seen.values().next().value!);
      const current = presenting.current;
      const matchesPresentation = current?.eventId === request.clientEventId;
      if (matchesPresentation) presenting.current = null;
      onReceipt(result, matchesPresentation ? current.advance : null);
    };
  }, [onReceipt, sessionId]);

  const flush = useCallback(() => {
    if (!userId || account.current !== userId) return;
    readSettledTrainingGrade(userId, lane).forEach(settle.current);
    if (!readPendingTrainingGrade(userId, lane)) return;
    void deliverPendingTrainingGrade(userId, result => {
      if (account.current !== userId) return;
      settle.current(result);
      if (result.kind !== "pending") refreshOutbox(value => value + 1);
    }, lane, { isCurrent: () => account.current === userId }).catch(() => undefined);
  }, [lane, userId]);

  useEffect(() => {
    if (!userId || !enabled && !readPendingTrainingGrade(userId, lane)) return;
    flush();
    return subscribeToTrainingGradeStorage(userId, () => {
      if (account.current !== userId) return;
      readSettledTrainingGrade(userId, lane).forEach(settle.current);
      refreshOutbox(value => value + 1);
    }, lane);
  }, [enabled, flush, lane, sessionId, userId]);

  const queue = useCallback(async ({
    cardKey,
    canQueueCurrent,
    queueWithoutSuccessor,
    reservation,
    prepareSuccessor,
    createGrade,
  }: QueueGrade<Advance>): Promise<false | true | "queued" | "occupied"> => {
    if (!enabled || !sessionId) return false;
    const pending = readPendingTrainingGrade(userId, lane);
    if (pending && pending.request.trainingSessionId !== sessionId) return false;
    if (readSettledTrainingGrade(userId, lane).some(result => {
      const { request } = result.grade;
      return result.kind === "accepted" && request.trainingSessionId === sessionId &&
        trainingGradeTargetKey(request) === cardKey;
    })) {
      flush();
      return "occupied";
    }
    const previous = presenting.current;
    if (saving.current || pending && (!canQueueCurrent || previous?.eventId !== pending.request.clientEventId)) {
      return "occupied";
    }
    const successor = previous ? null : prepareSuccessor();
    if (!successor && !canQueueCurrent && !queueWithoutSuccessor) return false;

    const grade: PendingTrainingGrade = {
      ...createGrade(),
      previousEventId: previous?.eventId,
      ...(reservation ? { reservation } : {}),
    };
    saving.current = true;
    try {
      const persistence = await persistTrainingGrade(userId, grade);
      if (persistence === "occupied") return "occupied";
      if (persistence === "unavailable") return pending || readPendingTrainingGrade(userId, lane) ? "occupied" : false;

      const isActive = account.current === userId;
      const mayAdvance = successor && isActive && successor.isCurrent();
      if (mayAdvance) {
        presenting.current = { eventId: grade.request.clientEventId, advance: successor.advance };
        successor.present();
      } else if (isActive) {
        refreshOutbox(value => value + 1);
      }
      if (isActive) {
        flush();
      } else if (account.current === null) {
        // Persistence can finish after the view unmounts. Submit the saved
        // request with its original account, without updating the old view.
        void deliverPendingTrainingGrade(userId, () => {}, lane, {
          isCurrent: () => account.current === null,
        }).catch(() => undefined);
      }
      return mayAdvance ? true : "queued";
    } finally {
      saving.current = false;
    }
  }, [enabled, flush, lane, sessionId, userId]);

  return { queue, resetPresentation, retryDelivery: flush };
}
