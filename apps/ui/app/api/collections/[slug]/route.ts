import { readCollectionPreviews } from "@/lib/previewServer";
import { NextRequest } from "next/server";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { Context, trialIdentity, trialResponse, validSlug } from "@/lib/guest/trial";
import { guestTimezoneHint } from "@/lib/guest/meterTrial";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(request: NextRequest, context: Context) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const { slug } = await context.params;
  if (!validSlug.test(slug)) return jsonNoStore({ error: "not_found" }, 404);
  const identity = trialIdentity(request);
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  const args = {
    p_slug: slug, p_digest: identity.existing ? identity.digest : null,
    p_user: auth.principal.userId, p_claim: request.method === "POST",
  };
  const timezone = args.p_claim && identity.existing ? guestTimezoneHint(request) : null;
  const { data, error } = timezone
    ? await service.supabase.rpc("resolve_trial_collection_v2", { ...args, p_timezone: timezone })
    : await service.supabase.rpc("resolve_trial_collection", args);
  if (error || !data) return jsonNoStore({ error: "collection_unavailable" }, 503);
  let topic = data;
  // A landing link may point to a curated list with no guest publication.
  // Editorial metadata identifies the list. Only the learner's catalog grants access.
  if (request.method === "GET" && data.error === "not_found") {
    const preview = (await readCollectionPreviews()).find(item => item.slug === slug);
    if (!preview) return trialResponse(data);
    const catalog = await auth.supabase.rpc("get_available_word_lists", {
      p_user_id: auth.principal.userId, p_language_code: preview.language, p_list_type: "curated",
    });
    if (catalog.error || !Array.isArray(catalog.data)) return jsonNoStore({ error: "collection_unavailable" }, 503);
    const list = catalog.data.find(row => row?.id === preview.listId && row.list_type === "curated"
      && row.language_code === preview.language);
    const count = list?.word_list_items?.[0]?.available_count;
    if (!Number.isSafeInteger(count) || count <= 0) return trialResponse(data);
    topic = {
      slug, collectionId: preview.listId, title: preview.title, language: preview.language, level: preview.level,
      count, examples: [], completed: 0, gameCompleted: 0,
    };
  }
  if (request.method === "GET" && !topic.error) {
    // Resolve the current account only. Re-read after a claim to include transferred guest work.
    const allowance = await auth.supabase.rpc("get_daily_exercise_allowance");
    if (!allowance.error && allowance.data) return jsonNoStore({ ...topic, allowance: allowance.data });
  }
  return trialResponse(topic);
}

export { handle as GET, handle as POST };
