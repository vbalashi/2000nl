import type { AssistantEditorDraft, DraftImportCollection, ImportCollectionTarget } from "@/lib/platform/personalCardAssistantContract";
import type { LibraryEntryFilters } from "@/lib/platform/librarySearchScope";
import type { DictionaryEntry } from "@/lib/types";
import type { LibraryHeadwordGroupResult } from "./libraryHeadwordGroupResults";

export type KeyedEditorDraft = AssistantEditorDraft & { sessionKey: string; importCollection?: ImportCollectionTarget };

export function prepareImportCollection(target: DraftImportCollection, importId: string, originalWord: string): ImportCollectionTarget {
  const name = target.name.trim();
  const materialTitle = target.materialTitle?.trim().slice(0, 300);
  const collection: ImportCollectionTarget = {importId, itemKey: originalWord.trim().normalize("NFC").toLowerCase(), name, source: target.source,
    ...(materialTitle && {materialTitle}), ...(target.source === "subtitles" && target.platform && {platform:target.platform})};
  if (target.source === "web" && target.url) {
    try {
      const url = new URL(target.url);
      url.search = "";
      url.hash = "";
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048) {
        collection.url = url.href;
      }
    } catch { /* The collection can still use the material title. */ }
  }
  return collection;
}

export type DictionarySearchTabState = {
  query: string;
  editorDrafts?: KeyedEditorDraft[];
  searchCategory?: import("@/lib/platform/dictionaryCategorySearch").DictionarySearchCategory;
  applyListFilter: boolean;
  collectionId?: string | null;
  collectionProgress?: "all" | "known" | "remaining";
  collectionContains?: string;
  collectionOwnership?: "owned" | "received" | null;
  labelId?: string | null;
  labelName?: string | null;
  wordResults: DictionaryEntry[];
  groupResults: LibraryHeadwordGroupResult[];
  groupPageCursors: Array<string | null>;
  groupHasMore: boolean;
  groupScopeKey?: string | null;
  entryFilters?: LibraryEntryFilters;
  groupTotal?: number | null;
  meaningTotal?: number | null;
  unavailableEntryCount?: number;
  selectedHeadwordGroupId: string | null;
  wordTotal: number;
  page: number;
  languageCode: string | null;
  dictionaryId: string | null;
  assistantDictionaryId?: string;
  detailSelection: {
    searchQuery?: string;
    searchResultKey?: string;
    openingFromNavigation?: boolean;
    editPersonal?: boolean;
    importBatchId?: string;
    importedCollection?: import("@/lib/platform/personalCardAssistantContract").ImportCollectionReceipt;
    addition?: {
      operationId:string;
      preview:import("@/lib/platform/personalCardAssistantContract").CollectionAdditionPreview;
      submitted?:import("./CollectionAddition").CollectionAdditionSubmission;
      receipt?:import("@/lib/platform/personalCardAssistantContract").CollectionAdditionReceipt;
    };
    entryId: string;
    headword: string;
    contentLanguageCode: string;
  } | null;
  mobileDetailOpen: boolean;
};

export const createDictionarySearchTabState = (): DictionarySearchTabState => ({
  query: "",
  applyListFilter: false,
  wordResults: [],
  groupResults: [],
  groupPageCursors: [null],
  groupHasMore: false,
  groupScopeKey: null,
  selectedHeadwordGroupId: null,
  wordTotal: 0,
  page: 1,
  languageCode: null,
  dictionaryId: null,
  detailSelection: null,
  mobileDetailOpen: false,
});
