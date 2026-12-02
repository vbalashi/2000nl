import { parsePersonalCatalogPage } from "@/lib/collections/sharing/personalCatalogContract";
import { copyUuid } from "./independentEntryCopyContract";
import {
  assistantCollectionWordLimit, type CollectionAdditionPreview, type CollectionAdditionRow,
} from "./personalCardAssistantContract";
import type { AuthenticatedSupabase } from "./serverSupabase";

import { collectionTermBatchSize, normalizeCollectionTerm as normalize, readAssistantCollectionTerms } from "./readAssistantCollectionTerms";

export async function prepareAssistantCollectionAddition(
  auth: AuthenticatedSupabase,
  args: Record<string, unknown>,
  context: {language: string; selectedId: unknown; selectedName: string | null; signal: AbortSignal},
): Promise<CollectionAdditionPreview | "invalid" | "unavailable"> {
  const { terms, collectionQuery, a2Count } = args;
  const estimate = typeof a2Count === "number" && Number.isInteger(a2Count) &&
    a2Count > 0 && a2Count <= assistantCollectionWordLimit ? a2Count : undefined;
  if ((a2Count !== undefined && (!estimate || context.language.split("-")[0] !== "nl")) ||
      (collectionQuery !== undefined && (typeof collectionQuery !== "string" || collectionQuery.length > 100)) ||
      !Array.isArray(terms) || !terms.length || terms.length > assistantCollectionWordLimit ||
      terms.some(term => typeof term !== "string" || !term.trim() || term.length > 100 || /[\r\n]/.test(term))) return "invalid";

  const explicit = typeof collectionQuery === "string" && collectionQuery.trim();
  const query = explicit || context.selectedName || "";
  const ownership = process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true" ? "all" : "owned";
  const limit = 10;
  const catalog = auth.supabase.rpc("read_personal_collection_catalog_v2", {
    p_query:query.slice(0,100), p_language_code:context.language, p_ownership:ownership, p_sort:query ? "name" : "recent",
    p_scope:"all", p_label_id:null, p_cursor:null, p_limit:limit,
  }).abortSignal(context.signal);

  const rows: CollectionAdditionRow[] = [];
  const seen = new Set<string>();
  const pending: CollectionAdditionRow[] = [];
  for (const raw of terms as string[]) {
    const term = raw.trim();
    const key = normalize(term);
    if (estimate && seen.has(key)) continue;
    const row: CollectionAdditionRow = {term, status:seen.has(key) ? "duplicate" : "unavailable", candidates:[]};
    rows.push(row);
    if (!seen.has(key)) pending.push(row);
    seen.add(key);
  }

  const lookupSignal = AbortSignal.any([context.signal, AbortSignal.timeout(18_000)]);
  for (let offset = 0; offset < pending.length && !lookupSignal.aborted; offset += collectionTermBatchSize) {
    const group = pending.slice(offset, offset + collectionTermBatchSize);
    try {
      const byTerm = await readAssistantCollectionTerms(auth.user.id, context.language, group.map(row => row.term), lookupSignal);
      for (const row of group) {
        const candidates = byTerm.get(row.term);
        if (!candidates) continue;
        row.candidates = candidates;
        row.status = candidates.length ? "found" : "missing";
      }
    } catch {
      // Keep this group retryable. Later groups can still return verified results.
    }
    if (estimate && rows.filter(row => row.status === "found").length >= estimate) break;
  }

  const {data, error} = await catalog;
  const page = !error && parsePersonalCatalogPage(data, limit, ownership);
  if (!page || !pending.some(row => row.status === "found" || row.status === "missing")) return "unavailable";
  const exact = query ? page.collections.filter(collection => normalize(collection.name) === normalize(query)) : [];
  const pinned = !explicit && copyUuid(context.selectedId) && page.collections.find(collection => collection.id === context.selectedId);
  const matches = pinned ? [pinned] : exact.length ? exact : page.collections;
  const selected = (pinned || (matches.length === 1 && matches[0])) || undefined;
  // Generated reserve words are useful only when the earlier candidates did not resolve.
  const found = estimate ? rows.filter(row => row.status === "found").slice(0,estimate) : [];
  const displayed = estimate
    ? [...found, ...rows.filter(row => row.status === "missing"), ...rows.filter(row => row.status === "unavailable")].slice(0,estimate)
    : rows;
  return {
    collections:matches.map(({id,name,ownership,itemCount}) => ({id,name,ownership,itemCount})),
    selectedCollectionId:selected?.ownership === "owned" ? selected.id : undefined,
    rows:displayed,
    estimatedA2:estimate,
  };
}
