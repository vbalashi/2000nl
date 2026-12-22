import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { useTrainingCoverageState } from "@/lib/training/activity/useTrainingCoverage";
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

export function useCollectionStats(owner: string | undefined, language: string, draft: TrainingSetupDraft, onMap: boolean) {
  const coverage = useTrainingCoverageState(owner, language, draft, onMap);
  const query = new URLSearchParams({language}).toString();
  const activity = useAccountRead(`/api/training/activity?${query}`, owner ?? "", parseCalendar, Boolean(owner), 0);
  return {
    coverage,
    pace: activity.status === "ready" && !activity.refreshFailed ? recentPace(activity.value) : undefined,
  };
}
