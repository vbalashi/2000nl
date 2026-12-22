import type { NextRequest } from "next/server";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { parseLibrarySelection } from "@/lib/platform/librarySearchScope";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { scopeMatchesSelection, type GameSelection } from "@/components/training/wordlist/libraryGameSelection";
import { gameAccount, gameBindings } from "../server";

export async function GET(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  try {
    const scope = new URL(request.url).searchParams.get("scope");
    if (scope === "all" || scope === "learning") {
      // Only IDs the learner can actually see, even if a dictionary is disabled.
      const candidates = await candidateIds();
      const query = scope === "learning"
        ? auth.supabase.rpc("word_games_learning_v1", { p_candidates: [...candidates] })
        : auth.supabase.rpc("word_games_scope_v1", {
          p_candidates: [...candidates], p_all: true, p_groups: [], p_query: "",
          p_dictionaries: null, p_filters: { parts: [], article: null }, p_material: null,
        });
      const { data, error } = await query.abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(12000)]));
      if (error || !Array.isArray(data?.entryIds) || !data.entryIds.every((id: string) => candidates.has(id)))
        return jsonNoStore({ error: "library_unavailable" }, 503);
      if (scope === "learning") {
        const visible = new Set(data.entryIds);
        if (!Array.isArray(data.learningIds) || !data.learningIds.every((id: string) => visible.has(id)))
          return jsonNoStore({ error: "library_unavailable" }, 503);
        return jsonNoStore({ entryIds: data.entryIds, learningIds: data.learningIds });
      }
      return jsonNoStore(data.entryIds);
    }
    const { data, error } = await auth.supabase.rpc("word_games_library_v1")
      .abortSignal(AbortSignal.timeout(12000));
    if (!error && Array.isArray(data)) return jsonNoStore(data);
  } catch {
    // Match the Library's unavailable state without exposing database errors.
  }
  return jsonNoStore({ error: "library_unavailable" }, 503);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseScope(value: unknown): { selection: GameSelection; total: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const { groups, all, query, language, category, total } = body;
  const scope = parseLibrarySelection(value);
  if (!scope?.filters || !("dictionaryIds" in body) || language !== "nl" ||
    Object.keys(body).some(key => !["groups","all","query","language","category","dictionaryIds","filters","material","total"].includes(key)) ||
    typeof total !== "number" || !Number.isSafeInteger(total) || total < 1 ||
    typeof query !== "string" || query.length > 200 || (category !== "headwords" && category !== "browse") ||
    (category === "headwords") !== !!query.trim() ||
    typeof all !== "boolean" || !Array.isArray(groups) || groups.length > 200 ||
    (all ? groups.length >= total : !groups.length || groups.length > total) ||
    groups.some(id => typeof id !== "string" || !uuid.test(id)) ||
    new Set(groups.map(id => id.toLowerCase())).size !== groups.length) return null;
  return { total, selection: { ...scope, filters: scope.filters, groups, all, query: query.trim(), language, category } };
}

// Unlike the manual picker, a Library launch never needs the full article index.
export async function POST(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  const input = await readBoundedJson(request, 32768);
  const scope = "body" in input && parseScope(input.body);
  if (!scope) return jsonNoStore({ error: "invalid_request" }, 400);
  const { selection, total } = scope;
  try {
    const candidates = await candidateIds();
    const { data, error } = await auth.supabase.rpc("word_games_scope_v1", {
      p_candidates: [...candidates], p_groups: selection.groups, p_all: selection.all, p_query: selection.query,
      p_dictionaries: selection.dictionaryIds, p_filters: selection.filters, p_material: selection.material ?? null,
    }).abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(12000)]));
    if (error?.code === "40001" || (!error && data && data.total !== total))
      return jsonNoStore({ error: "selection_changed" }, 409);
    if (!error && scopeMatchesSelection(data, selection, total) && data.entryIds.every(id => candidates.has(id)))
      return jsonNoStore(data);
  } catch {
    // Do not leak credentials, catalogue paths or SQL errors.
  }
  return jsonNoStore({ error: "library_unavailable" }, 503);
}


async function candidateIds() {
  const bindings = await gameBindings();
  return new Set(Object.values(bindings).flatMap(binding =>
    binding.partnerEntryId ? [binding.entryId, binding.partnerEntryId] : [binding.entryId]));
}
