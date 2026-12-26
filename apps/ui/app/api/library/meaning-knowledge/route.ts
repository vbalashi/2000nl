import { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { getAuthenticatedSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { isLibraryId, isLibraryLanguage, knowledgeBatchSize, parseMeaningKnowledge } from "@/lib/platform/wordsKnown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const invalid = () => jsonNoStore({ error: "invalid_request" }, 400);

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const input = await readBoundedJson(request, 32768);
  if ("error" in input) return input.error === "too_large" ? jsonNoStore({ error: "request_too_large" }, 413) : invalid();
  if (!input.body || typeof input.body !== "object" || Array.isArray(input.body)) return invalid();
  const { entryIds, language } = input.body as Record<string, unknown>;
  if (Object.keys(input.body).length !== 2 || !isLibraryLanguage(language) ||
      !Array.isArray(entryIds) || !entryIds.length || entryIds.length > knowledgeBatchSize ||
      !entryIds.every(isLibraryId)) return invalid();
  const ids = entryIds.map(id => id.toLowerCase());
  if (new Set(ids).size !== ids.length) return invalid();

  const { data, error } = await auth.supabase.rpc("read_meaning_knowledge_v1", {
    p_entry_ids: ids, p_language_code: language,
  }).abortSignal(request.signal);
  const rows = !error && parseMeaningKnowledge(data, ids);
  return rows ? jsonNoStore(rows) : jsonNoStore({ error: "knowledge_unavailable" }, 503);
}
