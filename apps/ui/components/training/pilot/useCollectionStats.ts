import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { useCollectionCoverage } from "@/lib/collections/useCollectionWords";
import { trainingMaterialKey } from "@/lib/training/activity/material";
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

type Source = {id:string; kind:"user" | "editorial" | "received"};

export function useCollectionStats(owner: string | undefined, language: string, draft: TrainingSetupDraft, source?: Source) {
  const material = useTrainingCoverageState(source ? undefined : owner, language, draft, false);
  // A filtered recipe can still link to its source. Its availability and
  // session progress retain their own, narrower denominators.
  const collection = useCollectionCoverage({
    owner: owner ?? "", language, id: source?.id ?? "", kind: source?.kind ?? "user", enabled:Boolean(owner && source),
  });
  const query = new URLSearchParams({language}).toString();
  const activity = useAccountRead(`/api/training/activity?${query}`, owner ?? "", parseCalendar, Boolean(owner), 0);
  return {
    coverage: source ? collection : material,
    wholeCollection: source ? !trainingMaterialKey(draft) : undefined,
    pace: activity.status === "ready" && !activity.refreshFailed ? recentPace(activity.value) : undefined,
  };
}
