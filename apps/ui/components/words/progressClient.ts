import { defaultSessionLength, type SessionLength } from "@/lib/preferences/sessionLength";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import type { WordEntry, WordHistory, WordPage, WordSummary, WordTopic } from "./types";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";

export function topicDraft(
  topic: Pick<WordTopic, "id" | "personal">,
  supportedModes?: TrainingSetupDraft["modes"],
  sessionSize: SessionLength = defaultSessionLength,
): TrainingSetupDraft {
  return meaningPracticeDraft({
    materialMode: "collection", listValue: (topic.personal ? "user:" : "curated:") + topic.id,
  }, supportedModes, sessionSize);
}

export function meaningPracticeDraft(
  material: Partial<TrainingSetupDraft>,
  supportedModes: TrainingSetupDraft["modes"] | undefined,
  sessionSize: SessionLength,
): TrainingSetupDraft {
  const directions: TrainingSetupDraft["modes"] = ["word-to-definition","definition-to-word"];
  return {
    family: "meaning", scenarioId: "understanding",
    modes: supportedModes ? directions.filter(mode => supportedModes.includes(mode)) : directions,
    listValue: "", sessionSize, cardFilter: "both", newReviewRatio: 2, dateWindow: "all", sourceValue: "all",
    ...material,
  };
}

export function progressPath(language: string, goal?: string, topic?: string, entry?: string, view?: "map" | "history", locale?: string) {
  const params = new URLSearchParams({language});
  if (locale) params.set("locale", locale);
  if (goal) params.set("goal", goal);
  if (view) params.set("view", view);
  if (topic) params.set("topic", topic);
  if (entry) params.set("entry", entry);
  return "/api/training/word-progress?" + params;
}

export async function readProgress<T extends WordEntry | WordHistory | WordPage | WordSummary>(
  owner: string, path: string, signal?: AbortSignal,
): Promise<T | null> {
  const response = await authenticatedAccountRequest(path, owner, {method: "GET", priority: "high", signal});
  if (response.status === 204 || response.status === 404) return null;
  if (!response.ok) throw new Error("progress_unavailable");
  return response.json();
}

export function readPreference(key: string) {
  try { return window.localStorage.getItem(key) ?? undefined; } catch { return undefined; }
}

export function savePreference(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* Optional on this device. */ }
}

export type RunTarget = { goal: string; topic: string } | { pick: string };
type Run = { id: string; target?: RunTarget };

// Store only navigation context. Membership and coverage always come from a fresh read.
export function readRun(key: string, sessionId?: string | null): Run | undefined {
  if (!sessionId) return;
  try {
    const run = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    if (run?.id !== sessionId) return;
    const target = run.target;
    if (typeof target?.pick === "string") return {id:sessionId, target:{pick:target.pick}};
    if (typeof target?.goal === "string" && typeof target?.topic === "string")
      return {id:sessionId, target:{goal:target.goal, topic:target.topic}};
    return {id:sessionId};
  } catch { /* Optional on this device. */ }
}

export function writeRun(key: string, run: Run) {
  try { window.sessionStorage.setItem(key, JSON.stringify(run)); } catch { /* Optional. */ }
}
