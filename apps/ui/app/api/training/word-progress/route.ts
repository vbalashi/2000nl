import type { NextRequest } from "next/server";
import { getAuthenticatedSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { getRequestInterfaceSnapshot } from "@/lib/i18n/serverSnapshot";
import { readPreviews } from "@/lib/previewServer";
import { wordHistory } from "@/lib/training/wordHistory";
import { withWordMapArt } from "@/lib/training/wordMapArt";
import { topicCoverage, wordProgress, wordProgressScope } from "@/lib/training/wordProgress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const params = request.nextUrl.searchParams;
  if (params.has("session")) {
    const sessionId = params.get("session");
    if (!sessionId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(sessionId) || [...params].length !== 1)
      return jsonNoStore({error:"invalid_session"}, 400);
    try {
      const {data, error} = await auth.supabase.rpc("get_training_session_new_meanings_v1", {p_session_id:sessionId});
      if (error || (data !== null && (!Number.isSafeInteger(data) || data < 0)))
        return jsonNoStore({error:"word_progress_unavailable"}, 503);
      return jsonNoStore({sessionId, newMeanings:data});
    } catch { return jsonNoStore({error:"word_progress_unavailable"}, 503); }
  }
  const scope = wordProgressScope(params);
  if (!scope) return jsonNoStore({ error: "invalid_word_progress_scope" }, 400);
  const empty = () => scope.topic || scope.entry
    ? jsonNoStore({ error: "word_progress_not_found" }, 404)
    : new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  try {
    const [previews, { catalogs }] = await Promise.all([readPreviews(), getRequestInterfaceSnapshot()]);
    const covers = previews.filter(item => item.language === scope.language);
    const { data, error } = await auth.supabase.rpc("get_word_progress_v1", {
      p_language_code: scope.language,
      p_list_ids: covers.map(item => item.listId),
      p_topic_id: scope.coverage ? null : scope.topic,
      p_entry_id: scope.entry,
    });
    if (error) return jsonNoStore({ error: "word_progress_unavailable" }, 503);
    if (scope.coverage && scope.topic) {
      const counts = topicCoverage(data, covers, scope.topic);
      return counts ? jsonNoStore(counts) : empty();
    }
    const catalog = Object.hasOwn(catalogs, scope.locale) ? catalogs[scope.locale] : catalogs.en;
    const result = wordProgress(data, covers, scope, catalog.features.wordProgress.goals);
    if (!result) return empty();
    if (scope.history && "word" in result) return jsonNoStore(await wordHistory(auth, result.id));
    return jsonNoStore(await withWordMapArt(result, covers));
  } catch {
    return jsonNoStore({ error: "word_progress_unavailable" }, 503);
  }
}
