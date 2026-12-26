import { asRecord } from "@/lib/platform/platformApiContracts";
import { getPlatformServiceSupabase, type AuthenticatedSupabase, type ServiceSupabase } from "@/lib/platform/serverSupabase";
import type { DictionaryLookupPayload as Entry } from "@/lib/platform/lookupService";
import { resolvePlatformLexicalTargets } from "@/lib/platform/platformV2LexicalDetails";
import { scopeMatchesSelection } from "@/components/training/wordlist/libraryGameSelection";
import { dictionaryQuestions } from "./dictionaryQuestions";
import { parseScope, uuid } from "./gameScope";

export class SelectionLimit extends Error {}
type Scope = NonNullable<ReturnType<typeof parseScope>>;

async function allowed(auth: AuthenticatedSupabase, candidates: string[], signal: AbortSignal, scope?: Scope) {
  const {selection} = scope ?? {};
  const ids = new Set<string>();
  if (candidates.length > 65536) throw new SelectionLimit();
  for (let offset = 0; offset < candidates.length; offset += 8192) {
    const chunk = candidates.slice(offset, offset + 8192);
    const { data, error } = await auth.supabase.rpc("word_games_scope_v1", {
      p_candidates: chunk, p_groups: selection?.groups ?? [], p_all: selection?.all ?? true,
      p_query: selection?.query ?? "", p_dictionaries: selection?.dictionaryIds ?? null,
      p_filters: selection?.filters ?? {parts: [], article: null}, p_material: selection?.material ?? null,
    }).abortSignal(signal);
    const requested = new Set(chunk);
    if (error || !Array.isArray(data?.entryIds) || (scope && !scopeMatchesSelection(data, scope.selection, scope.total)))
      throw new Error("Selection unavailable");
    for (const id of data.entryIds) if (requested.has(id)) ids.add(id);
  }
  return ids;
}

export async function selectionIds(auth: AuthenticatedSupabase, scope: Scope, signal: AbortSignal) {
  const {groups, all} = scope.selection;
  if ((all ? scope.total - groups.length : groups.length) > 200) throw new SelectionLimit();
  // The Library launch normally returns only the static intersection. Expand
  // its candidate set server-side, keeping the original filter and exclusions.
  const {data, error} = await auth.supabase.rpc("word_games_library_v1").abortSignal(signal);
  if (error || !Array.isArray(data)) throw new Error("Missing library");
  const selected = new Set(groups);
  const candidates = data.flatMap(row => selected.has(row.id) !== all ? row.entryIds : []);
  return allowed(auth, candidates, signal, scope);
}

async function read(service: ServiceSupabase, userId: string, ids: Set<string>, signal: AbortSignal) {
  const rows = new Map<string, Entry>();
  const pending = [...ids];
  // The article reader includes siblings. Discard every unrequested meaning.
  for (let offset = 0; offset < pending.length; offset += 25) {
    const {data, error} = await service.supabase.rpc("read_platform_v2_library_groups", {
      p_user_id: userId, p_entry_ids: pending.slice(offset, offset + 25),
    }).abortSignal(signal);
    if (error || !Array.isArray(data?.items)) throw new Error("Missing dictionary entries");
    for (const entry of data.items) if (ids.has(entry.id)) rows.set(entry.id, entry);
  }
  return rows;
}

export function parseIds(value: unknown): string[] | null {
  return Array.isArray(value) && value.length && value.length <= 500 &&
    value.every(id => typeof id === "string" && uuid.test(id)) && new Set(value).size === value.length ? value : null;
}

export async function readDictionaryQuestions(
  auth: AuthenticatedSupabase, input: string[] | Scope, signal: AbortSignal, formsOnly = false,
) {
  const ids = Array.isArray(input) ? await allowed(auth, input, signal) : await selectionIds(auth, input, signal);
  if (ids.size > 500) throw new SelectionLimit();
  if (!ids.size) return {entryIds: [], questions: []};
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) throw new Error("Reader unavailable");
  const userId = auth.principal.userId;
  const source = await read(service, userId, ids, signal);
  const entries = [...source.values()];
  // Do not hydrate unrelated relations. A past-tense answer only needs its source.
  let relationCount = 0;
  const linked = formsOnly ? [] : entries.map(entry => {
    const raw = asRecord(entry.raw);
    const lexical = asRecord(raw.lexical_v1);
    const relations = Array.isArray(lexical.relations) ? lexical.relations.filter(v =>
      asRecord(v).kind === "synonym" && !!asRecord(v).target_key) : [];
    relationCount += relations.length;
    return {...entry, raw: {...raw, lexical_v1: {...lexical, relations}}};
  });
  if (relationCount > 1500) throw new SelectionLimit();
  const links = await resolvePlatformLexicalTargets(service, {entries: linked, userId, signal, catalog: false});
  signal.throwIfAborted();
  const partners = new Set([...links.values()].map(link => link.targetEntryId).filter(id => !source.has(id)));
  const visible = await allowed(auth, [...partners], signal);
  const targets = await read(service, userId, visible, signal);
  const questions = dictionaryQuestions(entries, links, new Map([...source, ...targets]));
  return {entryIds: [...source.keys()], questions};
}
