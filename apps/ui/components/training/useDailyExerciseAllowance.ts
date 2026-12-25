"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { parseDailyExerciseAllowance, subscribeExerciseAllowanceChanges, type DailyExerciseAllowance } from "@/lib/training/dailyExerciseAllowance";

type Snapshot = {
  userId: string;
  allowance?: DailyExerciseAllowance | null;
  exhausted: boolean;
};

export function useDailyExerciseAllowance(userId: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const refreshRef = useRef<(() => Promise<void>) | undefined>();
  const refresh = useCallback(() => { void refreshRef.current?.(); }, []);
  useEffect(() => {
    const events = new Set<string>();
    let request: AbortController | undefined;
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    let current: Snapshot = { userId, exhausted: false };
    const publish = (snapshot: Snapshot) => { current = snapshot; setSnapshot(snapshot); };
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const { data, error } = await supabase.rpc("get_daily_exercise_allowance").abortSignal(controller.signal);
        if (error || !active || controller.signal.aborted) return;
        const allowance = parseDailyExerciseAllowance(data);
        publish({ userId, allowance, exhausted: allowance?.remaining === 0 });
        clearTimeout(resetTimer);
        if (allowance) {
          const delay = Math.min(2_147_483_647, Math.max(1_000, Date.parse(allowance.resetsAt) - Date.now() + 100));
          resetTimer = setTimeout(() => void refresh(), delay);
        }
      } catch { /* The last authoritative result remains visible while offline. */ }
    };
    refreshRef.current = refresh;
    const stop = subscribeExerciseAllowanceChanges(change => {
      if (change.userId && change.userId !== userId) return;
      if (!change.exhausted && current.allowance === null) return;
      if (!change.exhausted && events.has(change.eventId)) return;
      if (change.userId === userId) {
        events.add(change.eventId);
        if (events.size > 128) events.delete(events.values().next().value!);
        const { allowance } = current;
        if (change.exhausted) {
          publish({ userId, allowance, exhausted: true });
        } else if (allowance && Date.parse(allowance.resetsAt) > Date.now()) {
          const remaining = Math.max(0, allowance.remaining - 1);
          publish({ userId, allowance: { ...allowance, remaining, used: allowance.used + 1 }, exhausted: remaining === 0 });
        }
      }
      void refresh();
    });
    const refreshVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const pollExhaustion = setInterval(() => {
      if (current.exhausted && document.visibilityState === "visible") void refresh();
    }, 30_000);
    window.addEventListener("online", refreshVisible);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    void refresh();
    return () => {
      active = false;
      refreshRef.current = undefined;
      request?.abort();
      clearTimeout(resetTimer);
      clearInterval(pollExhaustion);
      stop();
      window.removeEventListener("online", refreshVisible);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [userId]);

  const ownSnapshot = snapshot?.userId === userId ? snapshot : undefined;
  return { allowance: ownSnapshot?.allowance, exhausted: ownSnapshot?.exhausted ?? false, refresh };
}
