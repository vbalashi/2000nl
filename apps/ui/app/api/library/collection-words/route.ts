import type { NextRequest } from "next/server";
import { getAuthenticatedSupabase, jsonNoStore, requirePlatformScope } from "@/lib/platform/serverSupabase";
import { collectionWordScope, parseCollectionCoverage, parseCollectionWords } from "@/lib/collections/collectionWords";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const denied = requirePlatformScope(auth, "platform:read");
  if (denied) return denied;
  const scope = collectionWordScope(request.nextUrl.searchParams);
  if (!scope) return jsonNoStore({ error: "invalid_collection_scope" }, 400);
  const missing = () => jsonNoStore({ error: "collection_not_found" }, 404);
  const unavailable = () => jsonNoStore({ error: "collection_words_unavailable" }, 503);
  try {
    const { data, error } = await auth.supabase.rpc("read_collection_words_v1", {
      p_list_id: scope.id, p_kind: scope.kind, p_language_code: scope.language, p_summary: scope.view === "summary",
    }).abortSignal(AbortSignal.timeout(9000));
    if (error) return error.code === "42501" ? missing() : unavailable();
    if (data === null) return missing();
    const result = scope.view === "summary" ? parseCollectionCoverage(data, scope) : parseCollectionWords(data, scope);
    return result ? jsonNoStore(result) : unavailable();
  } catch {
    return unavailable();
  }
}
