import { useCallback } from "react";
import { parseMaterialProgress } from "@/lib/training/activity/material";
import { parseActivityCalendar, type ActivityCalendar } from "@/lib/training/activity/model";
import { coverageDate, dayTotal } from "@/lib/training/activity/summary";
import { useAccountRead } from "@/lib/training/activity/useAccountRead";

const parseCalendar = (body: unknown) => parseActivityCalendar(body);

// A language-wide estimate, never a measurement of this particular collection.
export function recentPace(calendar: ActivityCalendar) {
  const first = coverageDate(calendar);
  if (!first) return undefined;
  let answers = 0, milliseconds = 0;
  for (const day of calendar.days.slice(-7)) {
    if (day.date < first || !day.activeMilliseconds || !dayTotal(day)) continue;
    answers += dayTotal(day);
    milliseconds += day.activeMilliseconds;
  }
  return answers >= 5 ? milliseconds / answers : undefined;
}

export function useCollectionStats(owner: string | undefined, language: string, id: string | undefined, count: number, resume = false) {
  const enabled = Boolean(owner && id);
  const measurePace = enabled || Boolean(owner && resume);
  const query = new URLSearchParams({language}).toString();
  const parse = useCallback((body: unknown) => parseMaterialProgress(body, language), [language]);
  const progress = useAccountRead(`/api/training/material-progress?${query}`, owner ?? "", parse, enabled, 0);
  const activity = useAccountRead(`/api/training/activity?${query}`, owner ?? "", parseCalendar, measurePace, 0);
  if (!measurePace) return {};
  const material = enabled && progress.status === "ready" && !progress.refreshFailed
    ? progress.value.materials.find(m => m.kind === "collection" && m.listType === "curated" && m.id === id && m.total === count)
    : undefined;
  return {
    started: material?.started,
    pace: activity.status === "ready" && !activity.refreshFailed ? recentPace(activity.value) : undefined,
  };
}
