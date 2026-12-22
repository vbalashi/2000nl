"use client";
import { useCallback, useState } from "react";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { materialKey, parseMaterialProgress, trainingMaterialKey } from "./material";
import { useAccountRead } from "./useAccountRead";

type Coverage = { started: number; total: number };

function parseTopicCoverage(value: unknown, id: string): Coverage | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.id !== id || typeof row.total !== "number" || !Number.isSafeInteger(row.total) ||
    typeof row.started !== "number" || !Number.isSafeInteger(row.started) ||
    row.started < 0 || row.started > row.total) return null;
  return { started: row.started, total: row.total };
}

/** A map topic uses the same visibility and manual-knowledge rules as its stars.
 * Other sources use the account's material read. Never expand a missing scope. */
export function useTrainingCoverageState(owner: string | undefined, language: string, draft: TrainingSetupDraft, onMap: boolean) {
  const key = trainingMaterialKey(draft);
  const topic = onMap && key?.startsWith("collection:") ? draft.listValue.split(":")[1] : undefined;
  const parse = useCallback((body: unknown) => topic
    ? parseTopicCoverage(body, topic)
    : parseMaterialProgress(body, language), [language, topic]);
  const path = topic
    ? "/api/training/word-progress?" + new URLSearchParams({language, view:"coverage", topic})
    : "/api/training/material-progress?" + new URLSearchParams({language});
  const [refresh, setRefresh] = useState(0);
  const data = useAccountRead(path, owner ?? "", parse, Boolean(owner && key), refresh);
  if (!key || !owner) return { status:"unavailable" } as const;
  if (data.status === "loading" || (data.status === "ready" && data.refreshing)) return { status:"loading" } as const;
  if (data.status !== "ready" || data.refreshFailed) return { status:"error", retry:() => setRefresh(n => n + 1) } as const;
  const row = "materials" in data.value
    ? data.value.materials.find(item => materialKey(item) === key)
    : data.value;
  return row ? { status:"ready", started:row.started, total:row.total } as const : { status:"unavailable" } as const;
}
