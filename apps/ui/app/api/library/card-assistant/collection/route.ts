import { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { copyUuid } from "@/lib/platform/independentEntryCopyContract";
import { getAuthenticatedSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({error:"first_party_required"}, 403);
  const parsed = await readBoundedJson(request, 4096);
  if ("error" in parsed) return jsonNoStore({error:"invalid_selection"}, 400);
  const input = parsed.body as Record<string, unknown> | null;
  if (!input || !copyUuid(input.operationId) || typeof input.name !== "string" ||
      !input.name.trim() || input.name.length > 120 || typeof input.language !== "string" ||
      !/^[a-z]{2,3}(-[a-zA-Z]+)?$/.test(input.language) || !Array.isArray(input.entryIds) ||
      !input.entryIds.length || input.entryIds.length > 10 || !input.entryIds.every(copyUuid))
    return jsonNoStore({error:"invalid_selection"}, 400);
  const {data,error} = await auth.supabase.rpc("create_assistant_collection_v1", {
    p_operation:input.operationId, p_name:input.name.trim(), p_language:input.language, p_entries:input.entryIds,
  });
  if (error || !copyUuid(data)) {
    const duplicate = error?.message === "duplicate_user_list";
    return jsonNoStore({error:duplicate ? "duplicate_user_list" : "collection_unavailable"}, duplicate ? 409 : 422);
  }
  return jsonNoStore({collectionId:data});
}
