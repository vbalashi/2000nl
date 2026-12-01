import { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { copyUuid } from "@/lib/platform/independentEntryCopyContract";
import { getAuthenticatedSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { parseCollectionAdditionReceipt } from "@/lib/platform/personalCardAssistantContract";

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({error:"first_party_required"}, 403);
  const parsed = await readBoundedJson(request, 8192);
  if ("error" in parsed) return jsonNoStore({error:"invalid_selection"}, 400);
  const input = parsed.body as Record<string, unknown> | null;
  if (!input || !copyUuid(input.operationId) || !copyUuid(input.collectionId) ||
      typeof input.language !== "string" || !/^[a-z]{2,3}(-[a-zA-Z]+)?$/.test(input.language) ||
      !Array.isArray(input.entryIds) || !input.entryIds.length || input.entryIds.length > 100 || !input.entryIds.every(copyUuid))
    return jsonNoStore({error:"invalid_selection"}, 400);
  const entryIds = [...new Set(input.entryIds.map(id => id.toLowerCase()))];
  const collectionId = input.collectionId.toLowerCase();
  const {data,error} = await auth.supabase.rpc("add_assistant_collection_meanings_v1", {
    p_operation:input.operationId, p_collection:collectionId, p_language:input.language, p_entries:entryIds,
  });
  const receipt = parseCollectionAdditionReceipt(data, collectionId, entryIds.length);
  if (!error && receipt) return jsonNoStore(receipt);
  if (error?.message === "collection_audience_confirmation_required")
    return jsonNoStore({error:error.message}, 409);
  return jsonNoStore({error:"collection_unavailable"}, error?.code === "40001" ? 409 : 422);
}
