import { supabase } from "../supabaseClient";
import type { LibraryEntryFilters } from "../platform/librarySearchScope";
import { translationRequestHeaders } from "../translation/translationApiClient";
import type {
  ActiveTrainingScope,
  AvailableDictionarySource,
  AvailableLearningLanguage,
  CardFilter,
  EntryLearningListMembership,
  WordEntrySearchResult,
  WordListSummary,
  WordListType,
} from "../types";
import {
  mapActiveTrainingScope,
  mapAvailableDictionarySource,
  mapAvailableLearningLanguage,
  mapCuratedListSummary,
  mapDictionaryEntry,
  mapUserListSummary,
} from "./wordMappers";

type WordSearchFilters = {
  entryFilters?: LibraryEntryFilters;
  query?: string;
  partOfSpeech?: string;
  isNt2?: boolean;
  filterFrozen?: boolean;
  filterHidden?: boolean;
  languageCode?: string;
  dictionaryIds?: string[];
  page?: number;
  pageSize?: number;
};

type DictionarySearchGroupId =
  | "headwords"
  | "examples"
  | "definitions"
  | "alphabetical";

type GroupedDictionarySearchFilters = {
  query?: string;
  languageCode?: string;
  dictionaryIds?: string[];
  limit?: number;
};

type GroupedDictionarySearchResultGroup = {
  id: DictionarySearchGroupId;
  label: string;
  total: number | null;
  count: WordEntrySearchResult["groups"] extends Array<infer G>
    ? G extends { count?: infer C }
      ? C
      : never
    : never;
  hasMore: boolean;
  nextCursor: string | null;
  items: ReturnType<typeof mapDictionaryEntry>[];
};

const GROUP_LABELS: Record<DictionarySearchGroupId, string> = {
  headwords: "Hoofdwoorden",
  examples: "Voorbeeldzinnen",
  definitions: "Binnen definities",
  alphabetical: "Alfabetisch",
};

const GROUP_MATCH_LABELS: Record<DictionarySearchGroupId, string> = {
  headwords: "Exacte match",
  examples: "In voorbeeld",
  definitions: "In betekenis",
  alphabetical: "Alfabetisch",
};

const GROUP_RANKS: Record<DictionarySearchGroupId, number> = {
  headwords: 1,
  examples: 4,
  definitions: 5,
  alphabetical: 6,
};

type EntryLearningListMembershipRpcList = {
  id?: string | null;
  kind?: string | null;
  list_type?: string | null;
  name?: string | null;
  description?: string | null;
  primary_language_code?: string | null;
  item_count?: number | null;
  editable?: boolean | null;
  read_only_reason?: string | null;
  is_active_training_list?: boolean | null;
};

type EntryLearningListMembershipRpcRow = {
  entry_id?: string | null;
  lists?: EntryLearningListMembershipRpcList[] | null;
};

const READ_ONLY_REASONS = new Set([
  "curated",
  "not-owner",
  "unavailable",
]);

// The RPCs enforce auth.uid() server-side; the local session only names the caller.
async function sessionUserId(): Promise<{
  userId: string | null;
  error: { message: string } | null;
}> {
  const { data, error } = await supabase.auth.getSession();
  return {
    userId: data?.session?.user?.id ?? null,
    error: error ? { message: error.message } : null,
  };
}

const mapEntryLearningListMembership = (
  row: EntryLearningListMembershipRpcList,
): EntryLearningListMembership | null => {
  if (!row?.id || !row.name) return null;

  const listType =
    row.kind === "curated" || row.list_type === "curated" ? "curated" : "user";
  const readOnlyReason =
    typeof row.read_only_reason === "string" &&
    READ_ONLY_REASONS.has(row.read_only_reason)
      ? (row.read_only_reason as EntryLearningListMembership["readOnlyReason"])
      : listType === "curated"
        ? "curated"
        : undefined;

  return {
    listId: row.id,
    listType,
    name: row.name,
    description: row.description ?? null,
    itemCount: typeof row.item_count === "number" ? row.item_count : undefined,
    primaryLanguageCode: row.primary_language_code ?? null,
    editable: row.editable ?? listType === "user",
    readOnlyReason,
    isActiveTrainingList: Boolean(row.is_active_training_list),
  };
};

export async function fetchCuratedLists(
  languageCode?: string,
  signal?: AbortSignal,
): Promise<WordListSummary[]> {
  const { userId, error: userError } = await sessionUserId();
  if (userError || !userId) {
    console.error(
      "Error resolving user before fetching curated lists",
      userError ?? { message: "not_authenticated" },
    );
    throw userError ?? new Error("not_authenticated");
  }

  const query = supabase.rpc("get_available_word_lists", {
    p_user_id: userId,
    p_language_code: languageCode ?? null,
    p_list_type: "curated",
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);

  if (error || !Array.isArray(data)) {
    if (error) console.error("Error fetching curated lists", error);
    throw error ?? new Error("curated_lists_unavailable");
  }

  return data.map(mapCuratedListSummary);
}

export async function fetchUserLists(
  userId: string,
  languageCode?: string,
  signal?: AbortSignal,
): Promise<WordListSummary[]> {
  const query = supabase.rpc("get_available_word_lists", {
    p_user_id: userId,
    p_language_code: languageCode ?? null,
    p_list_type: "user",
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error || !Array.isArray(data)) {
    throw error ?? new Error("user_lists_unavailable");
  }
  return data.map(mapUserListSummary);
}

export async function fetchAvailableLearningLanguages(
  userId: string,
  signal?: AbortSignal,
): Promise<AvailableLearningLanguage[]> {
  const request = supabase.rpc("get_available_learning_languages", {
    p_user_id: userId,
  });
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);

  if (error || !Array.isArray(data)) {
    if (error)
      console.error("Error fetching available learning languages", error);
    throw error ?? new Error("learning_languages_unavailable");
  }

  return data.map(mapAvailableLearningLanguage);
}

/** Strict catalog read for preference controls: failure is not an empty catalog. */
export async function fetchAvailableDictionarySourcesStrict(
  params: {
    userId: string;
    languageCode: string;
    trainingOnly?: boolean;
  },
  signal?: AbortSignal,
): Promise<AvailableDictionarySource[]> {
  const request = supabase.rpc(params.trainingOnly ? "get_training_dictionary_sources_v1" : "get_available_dictionary_sources", {
    p_user_id: params.userId,
    p_language_code: params.languageCode,
  });
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error || !Array.isArray(data))
    throw error ?? new Error("dictionary_sources_unavailable");
  return data.map(mapAvailableDictionarySource);
}

/** Preserve the legacy selector fallback; new settings use the strict boundary. */
export async function fetchAvailableDictionarySources(params: {
  userId: string;
  languageCode: string;
  trainingOnly?: boolean;
}): Promise<AvailableDictionarySource[]> {
  try {
    return await fetchAvailableDictionarySourcesStrict(params);
  } catch (error) {
    console.error("Error fetching available dictionary sources", error);
    return [];
  }
}

export async function fetchAvailableLists(
  userId: string,
  languageCode?: string,
  signal?: AbortSignal,
): Promise<WordListSummary[]> {
  const [curated, user] = await Promise.all([
    fetchCuratedLists(languageCode, signal),
    fetchUserLists(userId, languageCode, signal),
  ]);
  return [...curated, ...user];
}

export async function fetchActiveList(
  userId: string,
): Promise<{ listId: string | null; listType: WordListType | null }> {
  const { data, error } = await supabase.rpc("get_active_word_list", {
    p_user_id: userId,
  });

  if (error) {
    console.error("Error fetching active list", error);
  }

  return {
    listId: data?.active_list_id ?? null,
    listType: (data?.active_list_type as WordListType | null) ?? null,
  };
}

export async function fetchActiveTrainingScope(params: {
  userId: string;
  signal?: AbortSignal;
  languageCode: string;
  requireFresh?: boolean;
}): Promise<ActiveTrainingScope> {
  const query = supabase.rpc("get_active_training_scope", {
    p_user_id: params.userId,
    p_language_code: params.languageCode,
  });
  const { data, error } = await (params.signal ? query.abortSignal(params.signal) : query);

  if (error) {
    console.error("Error fetching active training scope", error);
    if (params.requireFresh || process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true") throw error;
  }

  if (params.requireFresh && !data) throw new Error("training_scope_unavailable");
  return mapActiveTrainingScope(data);
}

export async function fetchListSummaryById(params: {
  userId: string;
  signal?: AbortSignal;
  listId: string;
  listType: WordListType;
}): Promise<WordListSummary | null> {
  const query = supabase.rpc("get_word_list_summary", {
    p_user_id: params.userId,
    p_list_id: params.listId,
    p_list_type: params.listType,
  });
  const { data, error } = await (params.signal ? query.abortSignal(params.signal) : query);

  if (error || !data) {
    if (error && !params.signal?.aborted) {
      console.error("Error fetching list summary", error);
    }
    return null;
  }

  return params.listType === "user"
    ? mapUserListSummary(data)
    : mapCuratedListSummary(data);
}

export async function updateActiveList(params: {
  userId: string;
  listId: string | null;
  listType?: WordListType | null;
}) {
  const { error } = await supabase.rpc("update_active_word_list", {
    p_user_id: params.userId,
    p_list_id: params.listId,
    p_list_type: params.listId ? params.listType ?? "curated" : null,
  });

  if (error) {
    console.error("Error updating active list", error);
  }

  return { error };
}

export async function updateActiveTrainingScope(params: {
  userId: string;
  languageCode: string;
  listId: string | null;
  listType?: WordListType | null;
  activeScenario?: string | null;
  cardFilter?: CardFilter | null;
  modesEnabled?: string[] | null;
  newReviewRatio?: number | null;
  signal?: AbortSignal;
}): Promise<{ scope: ActiveTrainingScope | null; error: any }> {
  const request = supabase.rpc("update_active_training_scope", {
    p_user_id: params.userId,
    p_language_code: params.languageCode,
    p_list_id: params.listId,
    p_list_type: params.listId ? params.listType ?? "curated" : null,
    p_active_scenario: params.activeScenario ?? null,
    p_card_filter: params.cardFilter ?? null,
    p_modes_enabled: params.modesEnabled ?? null,
    p_new_review_ratio: params.newReviewRatio ?? null,
  });
  const { data, error } = await (params.signal ? request.abortSignal(params.signal) : request);

  if (error) {
    console.error("Error updating active training scope", error);
  }

  return { scope: error ? null : mapActiveTrainingScope(data), error };
}

export async function searchWordEntries(
  filters: WordSearchFilters = {},
): Promise<WordEntrySearchResult> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = filters.pageSize ?? 50;

  const { data, error } = await supabase.rpc("search_word_entries_gated", {
    p_query: filters.query || null,
    p_part_of_speech: filters.partOfSpeech || null,
    p_is_nt2: typeof filters.isNt2 === "boolean" ? filters.isNt2 : null,
    p_filter_frozen:
      typeof filters.filterFrozen === "boolean" ? filters.filterFrozen : null,
    p_filter_hidden:
      typeof filters.filterHidden === "boolean" ? filters.filterHidden : null,
    p_page: page,
    p_page_size: pageSize,
    p_language_code: filters.languageCode ?? null,
    p_dictionary_ids: filters.dictionaryIds?.length ? filters.dictionaryIds : null,
  });

  if (error) {
    console.error("Error searching word entries via gated RPC", error);
    return { items: [], total: 0 };
  }

  const result = data as {
    items: any[];
    total: number;
    is_locked: boolean;
    max_allowed: number | null;
  };

  return {
    items: (result?.items || []).map(mapDictionaryEntry),
    total: result?.total ?? 0,
    isLocked: result?.is_locked,
    maxAllowed: result?.max_allowed,
  };
}

const mapGroupedDictionarySearchEntry = (
  item: any,
  groupId: DictionarySearchGroupId,
): ReturnType<typeof mapDictionaryEntry> | null => {
  const entry = item?.entry;
  if (!entry?.id || !entry?.headword) return null;

  const dictionary = item?.dictionary ?? null;
  const match = item?.match ?? null;
  const definition =
    typeof entry.summaryDefinition === "string" && entry.summaryDefinition.trim()
      ? entry.summaryDefinition
      : typeof item?.displayText === "string" && item.displayText.trim()
        ? item.displayText
        : null;

  return mapDictionaryEntry({
    id: entry.id,
    dictionary_id: dictionary?.id ?? entry.dictionaryId ?? null,
    dictionary_name: dictionary?.name ?? null,
    dictionary_slug: dictionary?.slug ?? null,
    dictionary_kind: dictionary?.kind ?? null,
    language_code: entry.languageCode ?? null,
    headword: entry.headword,
    meaning_id: entry.meaningId ?? null,
    part_of_speech: entry.partOfSpeech ?? null,
    raw: definition ? { meanings: [{ definition }] } : {},
    is_nt2_2000: false,
    search_match_group:
      groupId === "headwords"
        ? "exact-headword"
        : groupId === "examples"
          ? "example"
          : groupId === "definitions"
            ? "definition"
            : "related-headword",
    search_match_label: GROUP_MATCH_LABELS[groupId],
    search_matched_text:
      match?.matchedText ?? (typeof item?.displayText === "string" ? item.displayText : null),
    search_matched_field: groupId,
    search_source_path: match?.sourcePath ?? null,
    search_group_rank: GROUP_RANKS[groupId],
    search_group_id: groupId,
  });
};

export async function searchDictionaryGroups(
  filters: GroupedDictionarySearchFilters = {},
): Promise<WordEntrySearchResult> {
  const query = filters.query?.trim();
  if (!query) return { items: [], total: 0, grouped: true, groups: [] };

  const response = await fetch("/api/platform/v1/search", {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(await translationRequestHeaders()),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      languageCode: filters.languageCode ?? null,
      dictionaryIds: filters.dictionaryIds?.length ? filters.dictionaryIds : null,
      limit: filters.limit ?? 6,
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || !Array.isArray(payload.groups)) {
    console.error("Error searching dictionary groups", payload);
    return { items: [], total: 0, grouped: true, groups: [] };
  }

  const groups: GroupedDictionarySearchResultGroup[] = payload.groups
    .filter((group: any) =>
      ["headwords", "examples", "definitions", "alphabetical"].includes(group?.id),
    )
    .map((group: any) => {
      const id = group.id as DictionarySearchGroupId;
      const items = Array.isArray(group.items)
        ? group.items
            .map((item: any) => mapGroupedDictionarySearchEntry(item, id))
            .filter(Boolean)
        : [];
      return {
        id,
        label: GROUP_LABELS[id],
        total: typeof group.total === "number" ? group.total : null,
        count: group.count,
        hasMore: Boolean(group.page?.hasMore),
        nextCursor: typeof group.page?.nextCursor === "string" ? group.page.nextCursor : null,
        items,
      };
    });

  const items = groups.flatMap((group) => group.items);
  const knownTotal = groups.reduce(
    (sum: number, group: GroupedDictionarySearchResultGroup) =>
      sum + (typeof group.total === "number" ? group.total : group.items.length),
    0,
  );

  return {
    items,
    total: knownTotal,
    grouped: true,
    groups: groups.map((group) => ({
      id: group.id,
      label: group.label,
      total: group.total,
      count: group.count,
      hasMore: group.hasMore,
      nextCursor: group.nextCursor,
      itemCount: group.items.length,
    })),
  };
}

export async function fetchWordsForList(
  listId: string,
  listType: WordListType,
  filters: WordSearchFilters = {},
): Promise<WordEntrySearchResult> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = filters.pageSize ?? 50;

  const { data, error } = filters.entryFilters
    ? await supabase.rpc("fetch_library_collection_entries", {
        p_list_id:listId,p_list_type:listType,p_filters:filters.entryFilters,
        p_query:filters.query || null,p_language_code:filters.languageCode || null,
        p_page:page,p_page_size:pageSize,
      })
    : await supabase.rpc("fetch_words_for_list_gated", {
    p_list_id: listId,
    p_list_type: listType,
    p_query: filters.query || null,
    p_part_of_speech: filters.partOfSpeech || null,
    p_is_nt2: typeof filters.isNt2 === "boolean" ? filters.isNt2 : null,
    p_filter_frozen:
      typeof filters.filterFrozen === "boolean" ? filters.filterFrozen : null,
    p_filter_hidden:
      typeof filters.filterHidden === "boolean" ? filters.filterHidden : null,
    p_page: page,
    p_page_size: pageSize,
  });

  if (error) {
    if (filters.entryFilters) throw new Error("library_collection_read_failed");
    console.error("Error fetching words for list via gated RPC", error);
    return { items: [], total: 0 };
  }

  const result = data as {
    items: any[];
    total: number;
    is_locked: boolean;
    max_allowed: number | null;
  };

  if (filters.entryFilters && (!result || !Array.isArray(result.items) ||
      !Number.isSafeInteger(result.total) || result.total < 0)) {
    throw new Error("library_collection_contract_mismatch");
  }
  return {
    items: (result?.items || []).map(mapDictionaryEntry),
    total: result?.total ?? 0,
    isLocked: result?.is_locked,
    maxAllowed: result?.max_allowed,
  };
}

export async function removeWordsFromUserList(
  listId: string,
  wordIds: string[],
): Promise<{ error: any }> {
  const uniqueWordIds = Array.from(new Set(wordIds.filter(Boolean)));
  if (!uniqueWordIds.length) return { error: null };

  const { userId, error: userError } = await sessionUserId();
  if (userError || !userId) {
    const error = userError ?? { message: "not_authenticated" };
    console.error("Error resolving user before removing words from list", error);
    return { error };
  }

  const { error } = await supabase.rpc("remove_entries_from_user_list", {
    p_user_id: userId,
    p_list_id: listId,
    p_entry_ids: uniqueWordIds,
  });

  if (error) {
    console.error("Error removing words from list", error);
  }
  return { error };
}

export async function deleteUserList(listId: string): Promise<{ error: any }> {
  const { userId, error: userError } = await sessionUserId();
  if (userError || !userId) {
    const error = userError ?? { message: "not_authenticated" };
    console.error("Error resolving user before deleting user list", error);
    return { error };
  }

  const { error } = await supabase.rpc("delete_user_word_list", {
    p_user_id: userId,
    p_list_id: listId,
  });

  if (error) {
    console.error("Error deleting user list", error);
  }
  return { error };
}

export async function createUserList(params: {
  userId: string;
  name: string;
  description?: string;
  language_code?: string;
  default_scenario_id?: string | null;
  card_policy?: WordListSummary["card_policy"] | null;
  card_type_ids?: string[] | null;
}): Promise<WordListSummary | null> {
  const { data, error } = await supabase.rpc("create_user_word_list", {
    p_user_id: params.userId,
    p_name: params.name,
    p_description: params.description ?? null,
    p_language_code: params.language_code ?? "nl",
    p_primary_language_code: params.language_code ?? "nl",
    p_default_scenario_id: params.default_scenario_id ?? null,
    p_card_policy: params.card_policy ?? "inherit",
    p_card_type_ids: params.card_type_ids ?? null,
  });

  if (error || !data) {
    console.error("Error creating user list", error);
    return null;
  }

  return mapUserListSummary(data);
}

export async function updateUserList(params: {
  userId: string;
  listId: string;
  name?: string;
  description?: string | null;
  language_code?: string;
  primary_language_code?: string;
  default_scenario_id?: string | null;
  clear_default_scenario?: boolean;
  card_policy?: WordListSummary["card_policy"] | null;
  card_type_ids?: string[] | null;
}): Promise<WordListSummary | null> {
  const { data, error } = await supabase.rpc("update_user_word_list", {
    p_user_id: params.userId,
    p_list_id: params.listId,
    p_name: params.name ?? null,
    p_description: params.description ?? null,
    p_language_code: params.language_code ?? null,
    p_primary_language_code: params.primary_language_code ?? params.language_code ?? null,
    p_default_scenario_id: params.default_scenario_id ?? null,
    p_card_policy: params.card_policy ?? null,
    p_card_type_ids: params.card_type_ids ?? null,
    p_clear_default_scenario: params.clear_default_scenario ?? false,
  });

  if (error || !data) {
    console.error("Error updating user list", error);
    return null;
  }

  return mapUserListSummary(data);
}

export async function addWordsToUserList(
  listId: string,
  wordIds: string[],
): Promise<{ error: any }> {
  const uniqueWordIds = Array.from(new Set(wordIds.filter(Boolean)));
  if (!uniqueWordIds.length) {
    return { error: null };
  }

  const { userId, error: userError } = await sessionUserId();
  if (userError || !userId) {
    const error = userError ?? { message: "not_authenticated" };
    console.error("Error resolving user before adding words to list", error);
    return { error };
  }

  const results = await Promise.all(
    uniqueWordIds.map((wordId) =>
      supabase.rpc("add_entry_to_user_list", {
        p_user_id: userId,
        p_list_id: listId,
        p_entry_id: wordId,
      }),
    ),
  );
  const error = results.find((result) => result.error)?.error ?? null;

  if (error) {
    console.error("Error adding words to list", error);
  }
  return { error };
}

/**
 * Fetch which of the given wordIds are already in a user list.
 * Returns a Set of word_ids that are present in the list.
 */
export async function fetchUserListMembership(
  listId: string,
  wordIds: string[],
): Promise<Set<string>> {
  if (!wordIds.length) return new Set();

  const { userId, error: userError } = await sessionUserId();
  if (userError || !userId) {
    console.error(
      "Error resolving user before fetching list membership",
      userError ?? { message: "not_authenticated" },
    );
    return new Set();
  }

  const { data, error } = await supabase.rpc("get_user_list_membership", {
    p_user_id: userId,
    p_list_id: listId,
    p_entry_ids: wordIds,
  });

  if (error) {
    console.error("Error fetching user list membership", error);
    return new Set();
  }

  const ids = (Array.isArray(data) ? data : []).filter(
    (id: any): id is string => typeof id === "string" && id.length > 0,
  );

  return new Set(ids);
}

/**
 * Fetch real learning-list memberships for entries.
 *
 * Dictionary source metadata is intentionally excluded by the RPC; returned
 * rows are curated learning-list memberships and user-owned list memberships.
 */
export async function fetchEntryListMemberships(
  entryIds: string[],
): Promise<Map<string, EntryLearningListMembership[]>> {
  const uniqueEntryIds = Array.from(new Set(entryIds.filter(Boolean)));
  const membershipsByEntry = new Map<string, EntryLearningListMembership[]>(
    uniqueEntryIds.map((id) => [id, []]),
  );
  if (!uniqueEntryIds.length) return membershipsByEntry;

  const { userId, error: userError } = await sessionUserId();
  if (userError || !userId) {
    const error = userError ?? { message: "not_authenticated" };
    console.error("Error resolving user before fetching entry list memberships", error);
    throw error;
  }

  const { data, error } = await supabase.rpc(
    "get_user_list_memberships_for_entries",
    {
      p_user_id: userId,
      p_entry_ids: uniqueEntryIds,
    },
  );

  if (error) {
    console.error("Error fetching entry list memberships", error);
    throw error;
  }

  const rows = Array.isArray(data)
    ? (data as EntryLearningListMembershipRpcRow[])
    : [];
  for (const row of rows) {
    if (!row?.entry_id || !uniqueEntryIds.includes(row.entry_id)) continue;
    const memberships = Array.isArray(row.lists)
      ? row.lists
          .map(mapEntryLearningListMembership)
          .filter((item): item is EntryLearningListMembership => Boolean(item))
      : [];
    membershipsByEntry.set(row.entry_id, memberships);
  }

  return membershipsByEntry;
}
