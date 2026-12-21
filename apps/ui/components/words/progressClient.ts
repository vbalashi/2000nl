import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import type { WordEntry, WordHistory, WordPage, WordSummary, WordTopic } from "./types";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";

export function topicDraft(
  topic: Pick<WordTopic, "id" | "personal">,
  supportedModes?: TrainingSetupDraft["modes"],
): TrainingSetupDraft {
  const directions: TrainingSetupDraft["modes"] = ["word-to-definition","definition-to-word"];
  return {
    family: "meaning", scenarioId: "understanding",
    modes: supportedModes ? directions.filter(mode => supportedModes.includes(mode)) : directions,
    materialMode: "collection", listValue: (topic.personal ? "user:" : "curated:") + topic.id,
    sessionSize: 5, cardFilter: "both", newReviewRatio: 2, dateWindow: "all", sourceValue: "all",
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

type Run = {
  id: string;
  before?: { key: string; version: string; known: number };
  target?: { goal: string; topic: string };
};

// Retain just one comparable score and the return address across a reload.
// These values never participate in scheduling or a membership decision.
export function readRun(key: string, sessionId?: string | null): Run | undefined {
  if (!sessionId) return;
  try {
    const run = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    if (run?.id === sessionId) return run;
  } catch { /* Fall back to the current score. */ }
}

export function writeRun(key: string, run: Run) {
  try { window.sessionStorage.setItem(key, JSON.stringify(run)); } catch { /* Optional. */ }
}

export function scoreChange(run: Run | undefined, summary: WordSummary) {
  const previous = run?.before;
  if (!previous || previous.key !== summary.goal.key || previous.version !== summary.version ||
    !Number.isSafeInteger(previous.known)) return;
  return summary.goal.known - previous.known;
}
