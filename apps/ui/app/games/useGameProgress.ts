"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {authenticatedJsonHeaders} from "@/lib/platform/platformV2Http";
import type {Item, Rating} from "./model";
import {parseProgress, recordAnswer, type Progress} from "./progress";

class GameLimitReached extends Error {}

type Attempt = {attemptId: string; question: Pick<Item, "id" | "key">; result: Rating; answer?: string};

async function accountProgress(userId: string, attempt?: Attempt, signal?: AbortSignal): Promise<Progress> {
  const headers = await authenticatedJsonHeaders(userId);
  const response = await fetch("/games/results", {
    method: attempt ? "POST" : "GET",
    headers, cache: "no-store",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(12000),
    keepalive: !!attempt,
    body: attempt ? JSON.stringify({
      attemptId: attempt.attemptId, questionId: attempt.question.id, result: attempt.result, answer: attempt.answer,
    }) : undefined,
  });
  if (response.status === 429 && (await response.json()).error === "daily_game_limit_reached") {
    throw new GameLimitReached();
  }
  const result = response.ok && parseProgress(await response.json());
  if (!result) throw new Error("Game progress unavailable");
  return result;
}

export function useGameProgress(userId: string, onPendingChange?: (pending: boolean) => void) {
  const [progress, setProgress] = useState<Progress>();
  const [failedRead, setFailedRead] = useState(false);
  const [failedWrite, setFailedWrite] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // Only in-flight requests live here. Replaying a lost acknowledgement reuses its attempt ID.
  const queue = useRef<Attempt[]>([]);
  const writing = useRef(false);
  const pending = useRef(onPendingChange);
  pending.current = onPendingChange;

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    async function read(initial: boolean) {
      if (queue.current.length) return;
      try {
        const response = await accountProgress(userId, undefined, signal).catch(error => {
          if (signal.aborted || !initial) throw error;
          return accountProgress(userId, undefined, signal);
        });
        if (signal.aborted || queue.current.length) return;
        setFailedRead(false);
        setProgress(current => current && current.turn > response.turn ? current : response);
      } catch {
        if (!signal.aborted && initial) setFailedRead(true);
      }
    }
    void read(true);
    function onFocus() {
      if (document.visibilityState === "visible") void read(false);
    }
    function onUnload(event: BeforeUnloadEvent) {
      if (queue.current.length) event.preventDefault();
    }
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [userId, refresh]);

  const reset = progress?.allowance?.resetsAt;
  const exhausted = progress?.allowance?.remaining === 0;
  useEffect(() => {
    if (!reset) return;
    const delay = Math.max(1000, Date.parse(reset) - Date.now() + 100);
    const timer = window.setTimeout(() => setRefresh(n => n + 1), exhausted ? Math.min(delay, 30000) : delay);
    return () => clearTimeout(timer);
  }, [reset, exhausted, refresh]);

  const flush = useCallback(async () => {
    if (writing.current || !queue.current.length) return;
    writing.current = true;
    setFailedWrite(false);
    try {
      while (queue.current.length) {
        const attempt = queue.current[0];
        let saved: Progress;
        try {
          saved = await accountProgress(userId, attempt);
        } catch (error) {
          if (error instanceof GameLimitReached) throw error;
          saved = await accountProgress(userId, attempt);
        }
        queue.current.shift();
        const current = queue.current.reduce((state, next) =>
          recordAnswer(state, next.question, next.result, false), saved);
        setProgress(current);
      }
      pending.current?.(false);
    } catch (error) {
      if (error instanceof GameLimitReached) {
        // Another device spent the remaining questions. Drop optimistic turns
        // and re-read the committed snapshot instead of retrying them tomorrow.
        queue.current = [];
        pending.current?.(false);
        setProgress(undefined);
        setRefresh(n => n + 1);
      } else setFailedWrite(true);
    } finally {
      writing.current = false;
    }
  }, [userId]);

  function answer({id, key, dictionary}: Item, result: Rating, retry: boolean, value?: string) {
    // Correcting a mistake on the recap screen does not replace the first answer.
    if (retry) return;
    const question = {id, key};
    queue.current.push({attemptId: crypto.randomUUID(), question, result, answer: dictionary ? value : undefined});
    pending.current?.(true);
    setProgress(current => current && recordAnswer(current, question, result, false));
    void flush();
  }

  function discardUnconfirmed() {
    queue.current = [];
    setFailedWrite(false);
    pending.current?.(false);
    setProgress(undefined);
    setRefresh(n => n + 1);
  }
  return {progress, failedRead, failedWrite, answer, retryWrite: flush, discardUnconfirmed};
}
