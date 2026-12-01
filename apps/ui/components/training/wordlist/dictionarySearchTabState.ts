import type { AssistantEditorDraft } from "@/lib/platform/personalCardAssistantContract";
import type { LibraryEntryFilters } from "@/lib/platform/librarySearchScope";
import type { DictionaryEntry } from "@/lib/types";
import type { LibraryHeadwordGroupResult } from "./libraryHeadwordGroupResults";

export type KeyedEditorDraft = AssistantEditorDraft & { sessionKey: string };

export type DictionarySearchTabState = {
  query: string;
  editorDrafts?: KeyedEditorDraft[];
  searchCategory?: import("@/lib/platform/dictionaryCategorySearch").DictionarySearchCategory;
  applyListFilter: boolean;
  collectionId?: string | null;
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
  detailSelection: {
    searchResultKey?: string;
    openingFromNavigation?: boolean;
    editPersonal?: boolean;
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
