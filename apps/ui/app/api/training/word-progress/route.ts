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
    const localized = previews.filter(item => item.language === scope.language);
    // Level collections may be published without public artwork or preview pages.
    // The progress RPC still decides which collections and entries are readable.
    let covers: Parameters<typeof wordProgress>[1] = localized;
    if (!localized.length) {
      const levels = ["A1", "A2", "B1", "B2", "C1", "C2"];
      const slugs = levels.map(level => `dilum-${scope.language}-level-${level.toLowerCase()}`);
      const lists = await auth.supabase.from("word_lists").select("id,slug,name")
        .eq("language_code", scope.language).in("slug", slugs);
      if (lists.error) return jsonNoStore({ error: "word_progress_unavailable" }, 503);
      covers = slugs.flatMap((slug, index) => {
        const list = lists.data?.find(item => item.slug === slug);
        return list ? [{ listId: list.id, title: list.name, subtitle: levels[index], level: levels[index] }] : [];
      });
    }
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
    return jsonNoStore(await withWordMapArt(result, localized));
  } catch {
    return jsonNoStore({ error: "word_progress_unavailable" }, 503);
  }
}
