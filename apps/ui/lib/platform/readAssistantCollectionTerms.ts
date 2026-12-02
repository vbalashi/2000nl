import { copyUuid } from "./independentEntryCopyContract";
import type { SourceHit } from "./personalCardAssistantContract";
import { getPlatformServiceSupabase } from "./serverSupabase";

export const collectionTermBatchSize = 20;
export const normalizeCollectionTerm = (term: string) => term.trim().normalize("NFC").toLowerCase();

function isHit(value: unknown): value is SourceHit {
  if (!value || typeof value !== "object") return false;
  const hit = value as Record<string, unknown>;
  return copyUuid(hit.entryId) && copyUuid(hit.dictionaryId)
    && typeof hit.word === "string" && Boolean(hit.word.trim()) && hit.word.length <= 300
    && typeof hit.dictionary === "string" && Boolean(hit.dictionary.trim()) && hit.dictionary.length <= 300
    && typeof hit.definition === "string" && Boolean(hit.definition.trim()) && [...hit.definition].length <= 400;
}

/** Only an explicitly verified empty result is a miss. Keep missing or invalid rows retryable. */
export async function readAssistantCollectionTerms(userId: string, language: string, terms: string[], signal: AbortSignal) {
  const matches = new Map<string, SourceHit[]>();
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return matches;
  const {data, error} = await service.supabase.rpc("assistant_collection_terms_v1", {
    p_user: userId, p_language: language, p_terms: terms,
  }).abortSignal(signal);
  if (error || !Array.isArray(data)) return matches;

  const seen = new Set<string>();
  for (const row of data) {
    if (!row || typeof row.term !== "string" || !terms.includes(row.term)) continue;
    if (seen.has(row.term)) {
      matches.delete(row.term);
      continue;
    }
    seen.add(row.term);
    if (!Array.isArray(row.candidates) || row.candidates.length > 30 || !row.candidates.every(isHit)) continue;
    const hits: SourceHit[] = row.candidates;
    matches.set(row.term, hits.filter(hit => normalizeCollectionTerm(hit.word) === normalizeCollectionTerm(row.term)));
  }
  return matches;
}
