"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {authenticatedJsonHeaders} from "@/lib/platform/platformV2Http";
import type {Item, Rating} from "./model";
import {parseProgress, recordAnswer, type Progress} from "./progress";

type Attempt = {attemptId: string; question: Pick<Item, "id" | "key">; result: Rating};

async function accountProgress(userId: string, attempt?: Attempt, signal?: AbortSignal): Promise<Progress> {
  const headers = await authenticatedJsonHeaders(userId);
  const response = await fetch("/games/results", {
    method: attempt ? "POST" : "GET",
    headers, cache: "no-store",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(12000),
    keepalive: !!attempt,
    body: attempt ? JSON.stringify({
      attemptId: attempt.attemptId, questionId: attempt.question.id, result: attempt.result,
    }) : undefined,
  });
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
        } catch {
          saved = await accountProgress(userId, attempt);
        }
        queue.current.shift();
        const current = queue.current.reduce((state, next) =>
          recordAnswer(state, next.question, next.result, false), saved);
        setProgress(current);
      }
      pending.current?.(false);
    } catch {
      setFailedWrite(true);
    } finally {
      writing.current = false;
    }
  }, [userId]);

  function answer({id, key}: Item, result: Rating, retry: boolean) {
    // Correcting a mistake on the recap screen does not replace the first answer.
    if (retry) return;
    const question = {id, key};
    queue.current.push({attemptId: crypto.randomUUID(), question, result});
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
