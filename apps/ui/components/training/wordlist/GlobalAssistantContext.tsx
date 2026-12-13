"use client";

import React from "react";
import type { OwnNote } from "@/lib/collections/sharing/noteContract";
import type { DictionarySearchCategory } from "@/lib/platform/dictionaryCategorySearch";
import type { LibrarySearchScope } from "@/lib/platform/librarySearchScope";

export type AssistantMeaning = {
  entryId: string;
  word: string;
  languageCode: string;
  definition: string;
  translation: string | null;
  ordinal: number | null;
  editable?: boolean;
  examples?: string[];
  exercise?: {prompt:string; answer?:string};
  cardSide?: "front" | "back";
  cardTypeId?: string | null;
  presentationIdentity?: string;
  onOpenExclusion?: () => void;
  onEditPersonal?: () => void;
  onCopyToDictionary?: () => void;
  onNoteSaved?: (note: OwnNote) => void;
};

export type AssistantDraftSense = {
  key:string; word:string; definition:string; examples:string[];
  addExample:(text:string)=>void;
};

export type GlobalAssistantContext = Omit<AssistantMeaning, "entryId"> & {
  entryId: string | null;
  pendingMeaning?: boolean;
  draftSense?: AssistantDraftSense;
  query: string;
  scope: string;
  searchCategory: DictionarySearchCategory;
  libraryScope: LibrarySearchScope;
};

const Current = React.createContext<GlobalAssistantContext | null>(null);
const Publish = React.createContext<((value: GlobalAssistantContext | null) => void) | null>(null);

export function GlobalAssistantContextProvider({ children }: React.PropsWithChildren) {
  const [context, setContext] = React.useState<GlobalAssistantContext | null>(null);
  return (
    <Publish.Provider value={setContext}>
      <Current.Provider value={context}>{children}</Current.Provider>
    </Publish.Provider>
  );
}

export function useGlobalAssistantContext() {
  return React.useContext(Current);
}

export function usePublishLibraryAssistantContext(context: GlobalAssistantContext | null) {
  const publish = React.useContext(Publish);
  React.useLayoutEffect(() => {
    publish?.(context);
    return () => publish?.(null);
  }, [publish, context]);
}

// The article owns the active sense, which may change without selecting another search result.
export type AssistantArticleSelection = {
  articleId: string;
  userId?: string;
  meaning: AssistantMeaning | null;
};

export const LibraryActiveTrainingEntry = React.createContext<string | null>(null);

export const LibraryAssistantMeaning = React.createContext<
  ((value: AssistantArticleSelection | null) => void) | null
>(null);
