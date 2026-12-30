import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { parseLibrarySelection } from "@/lib/platform/librarySearchScope";
import type { DictionaryLookupPayload } from "@/lib/platform/lookupService";
import { isReferenceOnlyLexicalEntry } from "@/lib/platform/platformV2LexicalDetails";
import { platformV2LookupEnabled } from "@/lib/platform/platformV2Rollout";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore, requirePlatformScope } from "@/lib/platform/serverSupabase";
import { readTrainingScenes, sceneBinding } from "@/lib/platform/trainingScenes";

export const runtime = "nodejs";

// One bounded page in Library order. Each group can also contain other senses
// of the same word, so only matchingEntryIds establish collection membership.
export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({error:"first_party_required"}, 403);
  const denied = requirePlatformScope(auth, "platform:read");
  if (denied) return denied;
  if (!platformV2LookupEnabled()) return jsonNoStore({src:null});
  const parsed = await readBoundedJson(request, 8192);
  if ("error" in parsed) return jsonNoStore({error:"invalid_request"}, parsed.error === "too_large" ? 413 : 400);
  const input = parsed.body as {language?:unknown} | null;
  const scope = parseLibrarySelection(input);
  const language = input?.language;
  if (typeof language !== "string" || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(language) ||
      !scope || (!scope.material && !scope.dictionaryIds?.length)) return jsonNoStore({error:"invalid_scope"}, 400);
  const scenes = await readTrainingScenes();
  if (!scenes) return jsonNoStore({src:null});
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  const {data, error} = await service.supabase.rpc(scope.material
    ? "lookup_platform_v2_library_material_entries" : "lookup_platform_v2_library_filtered_entries", {
    p_user_id:auth.principal.userId, p_language_code:language, p_query:"", p_dictionary_ids:scope.dictionaryIds,
    p_group_limit:12, p_group_entry_bound:50, p_filters:scope.filters ?? {},
    ...(scope.material ? {p_material:scope.material} : {}),
  }).abortSignal(request.signal);
  if (error || data?.error || !Array.isArray(data?.items) || !Array.isArray(data.page?.matchingEntryIds))
    return jsonNoStore({src:null});
  const matches = new Set(data.page.matchingEntryIds);
  for (const entry of data.items as DictionaryLookupPayload[]) {
    if (!matches.has(entry?.id) || entry.language_code !== language || !entry.dictionary_id ||
        (scope.dictionaryIds && !scope.dictionaryIds.includes(entry.dictionary_id)) ||
        isReferenceOnlyLexicalEntry(entry)) continue;
    const scene = sceneBinding(entry, scenes);
    // A decorative cover has neither a definition nor an attribution line.
    if (scene?.provider === "owned" && scene.status === "accept") return jsonNoStore({src:scene.src});
  }
  return jsonNoStore({src:null});
}
