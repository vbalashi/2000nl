import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import type { DailyExerciseAllowance } from "@/lib/training/dailyExerciseAllowance";
import type { GuestCollection } from "./guestLibrary";

export type Word = { id: string; word: string; definition: string; example: string | null };
export type Topic = {
  slug: string;
  title: string;
  language: string;
  level: string;
  count: number;
  started?: number;
  startedToday?: number;
  gamesAvailable?: boolean;
  gameCompleted?: number;
  completed: number;
  collectionId?: string;
  allowance?: DailyExerciseAllowance | null;
  card?: Word | null;
  art?: string;
  collections?: GuestCollection[];
};

// Started meanings include overlapping publications. Only actions taken here
// today move this session forward. The daily budget is shared across topics.
export function plan(topic: Topic) {
  const available = topic.card ? Math.min(topic.count - (topic.started ?? 0),
    topic.allowance?.remaining ?? Infinity) : 0;
  const position = available > 0 ? (topic.startedToday ?? topic.started ?? 0) % defaultSessionLength : 0;
  const total = Math.max(0, Math.min(defaultSessionLength, position + available));
  return { kind: "planned" as const, position, total, fraction: total ? position / total : 0 };
}
