"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useUserEventHints } from "@/lib/events/userEventHints";
import { defaultTrainingBindings, normalizeTrainingBindings, type TrainingBindings } from "@/components/training/trainingHotkeys";
import { trainingShortcutRepository, type TrainingShortcutChange } from "./trainingShortcutRepository";

export function useTrainingShortcutPreferences(userId: string) {
  const legacyKey = `2000nl:training-shortcuts:v1:${userId}`;
  const [bindings, setBindings] = useState<TrainingBindings>(defaultTrainingBindings);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const mounted = useRef(false);
  const readVersion = useRef(0);
  const writing = useRef(false);
  const invalidateReads = useCallback(() => { readVersion.current++; }, []);

  const refresh = useCallback(async () => {
    if (writing.current) return;
    const version = ++readVersion.current;
    const current = () => mounted.current && version === readVersion.current && !writing.current;
    try {
      const loaded = await trainingShortcutRepository.load(userId);
      if (!current()) return;
      let next = loaded.bindings;
      let legacy: TrainingBindings | undefined;
      try {
        const stored = localStorage.getItem(legacyKey);
        if (stored) legacy = normalizeTrainingBindings(JSON.parse(stored));
      } catch {
        // Old browser data is optional.
      }
      if (!loaded.configured && legacy && JSON.stringify(legacy) !== JSON.stringify(defaultTrainingBindings)) {
        next = (await trainingShortcutRepository.save(userId, { import: legacy })).bindings;
      }
      if (!current()) return;
      try { localStorage.removeItem(legacyKey); } catch { /* Storage may be blocked. */ }
      setBindings(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      setLoadStatus("ready");
    } catch {
      if (current()) setLoadStatus(previous => previous === "ready" ? previous : "error");
    }
  }, [legacyKey, userId]);

  const flushHints = useUserEventHints(userId, ["account.changed"], refresh, () => writing.current);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onFocus = () => { if (!document.hidden) void refresh(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      mounted.current = false;
      invalidateReads();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [invalidateReads, refresh]);

  const save = useCallback(async (change: TrainingShortcutChange) => {
    if (writing.current || loadStatus !== "ready") return;
    writing.current = true;
    invalidateReads();
    setSaving(true);
    setSaveError(false);
    try {
      const result = await trainingShortcutRepository.save(userId, change);
      if (mounted.current) setBindings(result.bindings);
      return result.conflict;
    } catch {
      if (mounted.current) setSaveError(true);
    } finally {
      writing.current = false;
      if (mounted.current) {
        setSaving(false);
        flushHints();
      }
    }
  }, [flushHints, invalidateReads, loadStatus, userId]);

  return { bindings, loadStatus, saving, saveError, save, refresh };
}

export type TrainingShortcutPreferences = ReturnType<typeof useTrainingShortcutPreferences>;
