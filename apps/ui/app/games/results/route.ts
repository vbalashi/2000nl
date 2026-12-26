import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { gameAccount, gameCatalog } from "../server";
import { accepts, dictionarySource } from "../model";
import { readDictionaryQuestions } from "../dictionaryReader";
import { parseProgress } from "../progress";

const unavailable = () => jsonNoStore({ error: "progress_unavailable" }, 503);
const invalid = () => jsonNoStore({ error: "invalid_attempt" }, 400);

function snapshot(data: unknown) {
  const progress = parseProgress(data);
  return progress ? jsonNoStore(progress) : unavailable();
}

export async function GET(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  try {
    const { data, error } = await auth.supabase.rpc("word_games_progress_v1").abortSignal(AbortSignal.timeout(6000));
    return error ? unavailable() : snapshot(data);
  } catch {
    return unavailable();
  }
}

export async function POST(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  const parsed = await readBoundedJson(request, 1024);
  if ("error" in parsed || !parsed.body || typeof parsed.body !== "object") return invalid();
  const {attemptId, questionId, result, answer} = parsed.body as Record<string, unknown>;
  const source = typeof questionId === "string" && dictionarySource(questionId);
  if (
    Object.keys(parsed.body).length !== (source ? 4 : 3) ||
    (source && (typeof answer !== "string" || answer.length > 96)) ||
    typeof attemptId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(attemptId) ||
    typeof questionId !== "string" || (result !== "yes" && result !== "miss" && result !== "hint")
  ) return invalid();

  try {
    // All locales share immutable question IDs. The server owns the skill key,
    // the learner's identity, the day boundary and the first-attempt decision.
    let key: string;
    if (source) {
      const current = await readDictionaryQuestions(auth, [source],
        AbortSignal.any([request.signal, AbortSignal.timeout(9000)]), questionId.startsWith("dict1_p_"));
      const item = current.questions.find(q => q.id === questionId);
      if (!item || typeof answer !== "string" || result !== (accepts(item, answer) ? "yes" : "miss")) return invalid();
      // Only a deliberate reveal sends an empty synonym answer. Never charge
      // or schedule an unmatched free-text guess, even from a stale client.
      if (item.skill === "synonym" && result === "miss" && answer !== "") return invalid();
      key = item.key;
    } else {
      const { items } = await gameCatalog("en");
      if (!Object.hasOwn(items, questionId)) return invalid();
      key = items[questionId].key;
    }
    const {data, error} = await auth.supabase.rpc("word_games_answer_v1", {
      p_attempt_id: attemptId, p_question_id: questionId, p_skill_key: key, p_result: result,
    }).abortSignal(AbortSignal.timeout(6000));
    if (error?.code === "PT429") return jsonNoStore({error: "daily_game_limit_reached"}, 429);
    if (error?.code === "PT409") return jsonNoStore({error: "attempt_conflict"}, 409);
    return error ? unavailable() : snapshot(data);
  } catch {
    return unavailable();
  }
}
