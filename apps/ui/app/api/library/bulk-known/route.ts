import { NextRequest } from "next/server";
import { meaningDirections } from "../../../../../../packages/shared/types/trainingKnownChoice";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { parseLibrarySelection } from "@/lib/platform/librarySearchScope";
import { platformV2ActionsEnabled } from "@/lib/platform/platformV2Rollout";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { isLibraryId, isLibraryLanguage, parseWordsKnownResult } from "@/lib/platform/wordsKnown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const invalid = () => jsonNoStore({ error: "invalid_request" }, 400);
const unavailable = () => jsonNoStore({ error: "bulk_unavailable" }, 503);
const previewKeys = new Set([
  "groups", "query", "language", "dictionaryIds", "filters", "material", "all", "category", "action", "directions",
]);

function previewParams(body: Record<string, unknown>) {
  const { groups, all, category, query, language, action, directions } = body;
  if (Object.keys(body).some(key => !previewKeys.has(key)) ||
      (action !== "mark" && action !== "remove") ||
      !Array.isArray(directions) || !directions.length || directions.length > 2 ||
      directions.some(direction => !meaningDirections.includes(direction)) ||
      new Set(directions).size !== directions.length ||
      typeof all !== "boolean" || !Array.isArray(groups) || groups.length > 200 ||
      (!all && !groups.length) || !groups.every(isLibraryId) ||
      new Set(groups.map(id => id.toLowerCase())).size !== groups.length ||
      (category !== "browse" && category !== "headwords") ||
      typeof query !== "string" || query.length > 200 || (category === "headwords" && !query.trim()) ||
      !isLibraryLanguage(language) || body.dictionaryIds === undefined) return null;
  const scope = parseLibrarySelection(body);
  if (!scope?.filters) return null;
  return {
    p_groups: groups, p_query: query.trim(), p_language: language, p_dictionaries: scope.dictionaryIds,
    p_filters: scope.filters, p_material: scope.material ?? null, p_all: all, p_category: category,
    p_action: action, p_directions: directions,
  };
}

const operations = {
  POST: "prepare_words_known_as_principal_v1",
  PUT: "confirm_words_known_as_principal_v1",
  DELETE: "undo_words_known_as_principal_v1",
  GET: "read_words_known_as_principal_v1",
} as const;

async function execute(request: NextRequest, method: keyof typeof operations) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  if (method !== "GET" && !platformV2ActionsEnabled()) return unavailable();

  const search = request.nextUrl.searchParams;
  let planId: string | undefined;
  let params: Record<string, unknown>;
  if (method === "GET") {
    const id = search.get("planId");
    if (!isLibraryId(id) || [...search].length !== 1) return invalid();
    planId = id;
    params = { p_plan_id: id };
  } else {
    if ([...search].length) return invalid();
    const input = await readBoundedJson(request, method === "POST" ? 32768 : 1024);
    if ("error" in input) {
      return input.error === "too_large" ? jsonNoStore({ error: "request_too_large" }, 413) : invalid();
    }
    if (!input.body || typeof input.body !== "object" || Array.isArray(input.body)) return invalid();
    const body = input.body as Record<string, unknown>;
    if (method === "POST") {
      const selection = previewParams(body);
      if (!selection) return invalid();
      params = selection;
    } else {
      // Confirmation and Undo can only name a plan. The browser cannot supply
      // replacement entries, directions, counts, versions or an account.
      if (Object.keys(body).length !== 1 || !isLibraryId(body.planId)) return invalid();
      planId = body.planId;
      params = { p_plan_id: planId };
    }
  }

  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  const { data, error } = await service.supabase.rpc(operations[method], {
    ...params, p_user_id: auth.principal.userId,
  });
  if (error) {
    if (error.code === "40001" || error.message === "selection_changed")
      return jsonNoStore({ error: "selection_changed" }, 409);
    if (error.message === "selection_too_broad") return jsonNoStore({ error: "selection_too_broad" }, 422);
    if (error.code === "42501" || error.message === "selection_unavailable")
      return jsonNoStore({ error: "selection_unavailable" }, 404);
    return error.code === "22023" ? invalid() : unavailable();
  }
  const result = parseWordsKnownResult(data);
  if (!result || (method === "POST") !== (result.status === "preview") ||
      (planId && result.planId !== planId) ||
      (method === "PUT" && result.status !== "committed" && result.status !== "undone") ||
      (method === "DELETE" && result.status !== "undone")) return unavailable();
  return jsonNoStore(result);
}

export const POST = (request: NextRequest) => execute(request, "POST");
export const PUT = (request: NextRequest) => execute(request, "PUT");
export const DELETE = (request: NextRequest) => execute(request, "DELETE");
export const GET = (request: NextRequest) => execute(request, "GET");
