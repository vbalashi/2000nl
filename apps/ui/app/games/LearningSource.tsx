import React, { useEffect, useRef, useState } from "react";
import { BookOpen, Check } from "lucide-react";
import { WaitingStars } from "@/components/words/WaitingStars";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import s from "./games.module.css";

type LearningScope = { entries: Set<string>; learning: Set<string> };

export function LearningSource({ userId, label, error, selected, onSelect }: {
  userId: string;
  label: string;
  error: string;
  selected: boolean;
  onSelect: (scope: LearningScope) => void;
}) {
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const pending = useRef<AbortController>();
  useEffect(() => () => pending.current?.abort(), [userId]);

  async function load() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setState("loading");
    try {
      const response = await fetch("/games/words?scope=learning", {
        headers: await authenticatedJsonHeaders(userId), cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error("Library unavailable");
      const { entryIds, learningIds } = await response.json();
      if (!Array.isArray(entryIds) || !entryIds.every(id => typeof id === "string")) throw new Error("Invalid scope");
      const entries = new Set<string>(entryIds);
      if (!Array.isArray(learningIds) || !learningIds.every(id => entries.has(id))) throw new Error("Invalid scope");
      if (!controller.signal.aborted) onSelect({ entries, learning: new Set(learningIds) });
    } catch {
      if (!controller.signal.aborted) setState("failed");
    }
  }

  return (
    <button className={s.row} type="button" onClick={load} disabled={state === "loading"}
      aria-busy={state === "loading"} aria-pressed={selected}>
      <BookOpen size={18} aria-hidden />
      <span>{label}{state === "failed" && <small role="alert">{error}</small>}</span>
      {state === "loading" ? <WaitingStars /> : selected && <Check size={16} aria-hidden />}
    </button>
  );
}
