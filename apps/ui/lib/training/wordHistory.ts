import { parseMeaningLearningProgress } from "../../../../packages/shared/types/meaningLearningProgress";
import type { AuthenticatedSupabase } from "@/lib/platform/serverSupabase";
import type { WordHistory, WordHistoryEvent } from "@/components/words/types";

const limit = 5;
const modes = { "word-to-definition": "direct", "definition-to-word": "reverse" } as const;

function timestamp(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("invalid_history_date");
  return value;
}

// Called only after the normal map read confirms the exact entry is still visible.
// Use the learner's own session and filter by meaning before limiting the log.
export async function wordHistory({ supabase, principal }: AuthenticatedSupabase, id: string): Promise<WordHistory> {
  const [snapshot, reviews, start] = await Promise.all([
    supabase.rpc("get_meaning_learning_progress_v1", { p_entry_id: id }),
    supabase.from("user_review_log").select("mode,grade,reviewed_at")
      .eq("user_id", principal.userId).eq("word_id", id).in("mode", Object.keys(modes))
      .gte("grade", 1).lte("grade", 4)
      .order("reviewed_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1),
    supabase.from("user_card_action_events").select("created_at")
      .eq("user_id", principal.userId).eq("entry_id", id).eq("action", "start-learning")
      .in("card_type_id", Object.keys(modes)).order("created_at", { ascending: true }).limit(1),
  ]);
  if (snapshot.error || reviews.error || start.error || !reviews.data || !start.data)
    throw new Error("word_history_unavailable");
  const progress = parseMeaningLearningProgress(snapshot.data);
  if (progress.entryId !== id) throw new Error("invalid_history_entry");

  const events: WordHistoryEvent[] = reviews.data.map(({ mode, grade, reviewed_at }) => {
    if ((mode !== "word-to-definition" && mode !== "definition-to-word") ||
      !Number.isInteger(grade) || grade < 1 || grade > 4) throw new Error("invalid_history_review");
    return { at: timestamp(reviewed_at), direction: modes[mode as keyof typeof modes], grade };
  });
  if (start.data.length) events.push({ at: timestamp(start.data[0].created_at) });

  const next: WordHistory["next"] = {};
  for (const d of progress.directions) {
    const direction = modes[d.cardTypeId];
    // A manual mark pauses scheduling. It is not a successful graded answer.
    if (d.knownMarkedAt) events.push({ at: d.knownMarkedAt, direction });
    else if (!progress.exclusionId && d.nextReviewAt && (d.phase === "learning" || d.phase === "reviewing"))
      next[direction] = d.nextReviewAt;
  }
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { id, next, events: events.slice(0, limit), more: events.length > limit };
}
