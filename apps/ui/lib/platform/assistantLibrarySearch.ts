import { getPlatformServiceSupabase, jsonNoStore } from "./serverSupabase";
import {
  EMPTY_LIBRARY_ENTRY_FILTERS,
  type LibrarySearchScope,
} from "./librarySearchScope";
import type { SourceHit } from "./personalCardAssistantContract";

function bounded(value: unknown, max: number) {
  return typeof value === "string" && value.length <= max ? value.trim() : null;
}

export function librarySearchTool(discovery: boolean) {
  return {
    type: "function",
    function: {
      name: "search_library",
      description:
        "Search accessible dictionary articles in the learning language. Use headwords to find the meanings or dictionary entries of a named word. Use definitions to find words by the text or concept in their definitions. Use examples to search usage in example sentences.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          group: {
            type: "string",
            enum: discovery
              ? ["definitions", "headwords", "examples"]
              : ["definitions", "headwords"],
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  };
}

export function assistantLibrarySearch(
  accountId: string,
  language: string,
  { dictionaryIds, filters, material }: LibrarySearchScope,
  signal: AbortSignal,
  limit = 6,
) {
  async function lookupPage(
    query: string,
    group: "definitions" | "headwords" | "examples" | "alphabetical",
    exact: boolean,
    batchSignal?: AbortSignal,
    cursor: string | null = null,
  ): Promise<
    | {
        hits: SourceHit[];
        hasMore: boolean;
        cursor: string | null;
        incomplete: boolean;
      }
    | Response
  > {
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return service;
    const { data, error } = await service.supabase
      .rpc("search_library_category_v1", {
        p_user_id: accountId,
        p_query: query,
        p_language_code: language,
        p_dictionary_ids: batchSignal ? null : dictionaryIds,
        p_filters: batchSignal
          ? EMPTY_LIBRARY_ENTRY_FILTERS
          : (filters ?? EMPTY_LIBRARY_ENTRY_FILTERS),
        p_material: batchSignal ? null : (material ?? null),
        p_group: group,
        p_limit: batchSignal ? 30 : limit,
        p_cursor: cursor,
      })
      .abortSignal(batchSignal ?? signal);
    const items = data?.groups?.[0]?.items;
    if (error || data?.error || !Array.isArray(items))
      return jsonNoStore({ error: "search_failed" }, 502);
    const matches: SourceHit[] = [];
    let relevant = 0;
    for (const hit of items) {
      const candidate = bounded(
        hit.entry?.summaryDefinition ?? hit.field?.text,
        8000,
      );
      const entryId = hit.entry?.id,
        dictionaryId = hit.dictionary?.id,
        dictionary = bounded(hit.dictionary?.name, 300),
        headword = bounded(hit.entry?.headword, 300);
      if (exact && headword && headword.normalize("NFC").toLowerCase() !== query.normalize("NFC").toLowerCase()) continue;
      relevant++;
      if (
        candidate &&
        headword &&
        dictionary &&
        typeof dictionaryId === "string" &&
        typeof entryId === "string" &&
        !matches.some((r) => r.entryId === entryId)
      ) {
        matches.push({
          entryId,
          dictionaryId,
          dictionary,
          word: headword,
          definition: batchSignal ? candidate.slice(0, 400) : candidate,
          ...(group === "examples" && hit.field?.text
            ? { example: String(hit.field.text).slice(0, 1500) }
            : {}),
        });
      }
    }
    const page = data.groups[0].page;
    return {
      hits: matches,
      hasMore: page?.hasMore === true,
      cursor: typeof page?.nextCursor === "string" ? page.nextCursor : null,
      incomplete: matches.length !== relevant,
    };
  }
  return lookupPage;
}
