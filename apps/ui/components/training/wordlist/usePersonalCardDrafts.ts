"use client";

import {useEffect, useRef, useState} from "react";
import type {QuestionDrafts} from "./PersonalCardAssistant";
import type {PersonalEditorSnapshot} from "@/lib/training/personalArticleClient";
import type {InitialPersonalSense, PendingPersonalSave, PersonalHeader} from "./PersonalDictionaryEntryDraft";

export type PersonalCardDraft = {
  sessionKey: string;
  importConflict?: {entryId:string | null};
  importedCollection?: import("@/lib/platform/personalCardAssistantContract").ImportCollectionReceipt;
  importCollection?: import("@/lib/platform/personalCardAssistantContract").ImportCollectionTarget;
  collectionTarget?: import("@/lib/platform/personalCardAssistantContract").DraftCollectionTarget;
  word: string;
  definition: string;
  partOfSpeech: string | null;
  anchorEntryId?: string;
  focusedEntryId?: string;
  article?: PersonalHeader["article"];
  kind?: PersonalHeader["kind"];
  initialSenses?: InitialPersonalSense[];
  recovery?: "confirmed"|"unknown";
  baseline?: PersonalEditorSnapshot;
  pending?: PendingPersonalSave;
  dirty?: boolean;
  headerDirty?: boolean;
};

export function hasDraftChanges(draft: PersonalCardDraft) {
  return !draft.anchorEntryId || !!draft.headerDirty || !!draft.initialSenses?.some(sense => !sense.entryId || sense.dirty);
}

function keepDraft(draft: PersonalCardDraft) {
  return hasDraftChanges(draft) && !!(draft.word.trim() || draft.definition.trim() || draft.dirty || draft.partOfSpeech);
}

type Shelf = {
  scope: string;
  drafts: PersonalCardDraft[];
  selected: string | null;
  // Questions belong to this mounted shelf only. Never serialize them with the card.
  questions?: Map<string, QuestionDrafts>;
};

function persistNewDrafts(storageKey:string, drafts:PersonalCardDraft[]) {
  // Existing entries must be re-read under current authorization after a reload.
  const local = drafts.filter(d => !d.anchorEntryId && keepDraft(d));
  try {
    if (local.length) sessionStorage.setItem(storageKey,JSON.stringify(local));
    else sessionStorage.removeItem(storageKey);
  } catch { /* Drafts remain available in the open Library. */ }
}

function restoreImportKey(draft: PersonalCardDraft) {
  const target = draft.importCollection;
  if (!target || target.itemKey) return draft;
  // Earlier shelves already encoded the immutable preview word in the session key.
  try {
    const [origin, batch, itemKey] = JSON.parse(draft.sessionKey);
    if (origin === "passage" && batch === target.importId && typeof itemKey === "string" && itemKey) {
      const importCollection = {...target, itemKey};
      const pending = draft.pending;
      return {...draft, importCollection, ...(pending?.request.importCollection && {
        pending:{...pending, request:{...pending.request, importCollection:{...pending.request.importCollection, itemKey}}},
      })};
    }
  } catch { /* Leave unrecognised keys for the existing save validation. */ }
  return draft;
}

export function usePersonalCardDrafts(userId:string, language:string) {
  const scope = JSON.stringify([userId, language]);
  const storageKey = "2000nl.personal-card-drafts.v1." + scope;
  const [shelf, setShelf] = useState<Shelf>({scope:"", drafts:[], selected:null});
  useEffect(() => {
    let drafts:PersonalCardDraft[] = [];
    try {
      const stored:unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) drafts = stored.filter(d => d && typeof d.sessionKey==="string" && typeof d.word==="string" && typeof d.definition==="string" && !d.anchorEntryId).map(restoreImportKey);
    } catch { /* Browser storage may be unavailable. */ }
    setShelf({scope, drafts, selected:null});
  }, [scope,storageKey]);
  const live = useRef(shelf);
  live.current = shelf;
  useEffect(() => {
    if (shelf.scope===scope) persistNewDrafts(storageKey,shelf.drafts);
  }, [shelf,scope,storageKey]);

  // Persist the confirmed entry ID only. Opening it rechecks library access.
  const confirmedImports = useRef(new Map<string, string>());
  function savedImport(key: string) {
    const id = storageKey + ".saved." + key;
    try { return sessionStorage.getItem(id) ?? confirmedImports.current.get(id); }
    catch { return confirmedImports.current.get(id); }
  }
  function markImportSaved(key: string, entryId: string) {
    const id = storageKey + ".saved." + key;
    confirmedImports.current.set(id, entryId);
    try { sessionStorage.setItem(id, entryId); } catch { /* Available in this tab's open library. */ }
  }

  const drafts = shelf.scope===scope ? shelf.drafts : [];
  const active = drafts.find(d=>d.sessionKey===shelf.selected) ?? null;
  const questionDrafts = active ? shelf.questions?.get(active.sessionKey) : undefined;
  function openMany(selected: PersonalCardDraft[]) {
    if (!selected.length) return;
    setShelf(current => {
      if (current.scope !== scope) return current;
      const requested = new Map(selected.map(draft => [draft.sessionKey, draft]));
      const retained = current.drafts.filter(draft => requested.has(draft.sessionKey) || keepDraft(draft) ||
        Array.from(current.questions?.get(draft.sessionKey)?.values() ?? []).some(question => question.draft.trim())).map(draft => {
        const target = requested.get(draft.sessionKey)?.importCollection;
        // A pre-import local draft can acquire a destination without replacing its edited content.
        if (target && !draft.importCollection && !draft.anchorEntryId && !draft.pending) return {...draft, importCollection:target};
        return draft;
      });
      const existing = new Set(retained.map(draft => draft.sessionKey));
      const added = selected.filter(draft => {
        if (existing.has(draft.sessionKey)) return false;
        existing.add(draft.sessionKey);
        return true;
      });
      const questions = new Map(current.questions);
      for (const key of questions.keys()) if (!existing.has(key)) questions.delete(key);
      const key = selected[0].sessionKey;
      if (!questions.has(key)) questions.set(key, new Map());
      return { ...current, drafts: [...added, ...retained], selected: key, questions };
    });
  }
  function open(draft: PersonalCardDraft) {
    openMany([draft]);
  }
  function update(key:string, patch:Partial<PersonalCardDraft>) {
    setShelf(current=>current.scope!==scope ? current : {...current,drafts:current.drafts.map(d=>d.sessionKey===key ? {...d,...patch} : d)});
  }
  function checkpoint(key:string, patch:Partial<PersonalCardDraft>) {
    const current = live.current;
    if (current.scope!==scope) return;
    const next = {...current,drafts:current.drafts.map(d=>d.sessionKey===key ? {...d,...patch} : d)};
    // Persist the request identity and immutable body before the HTTP request, even
    // if the page is reloaded before React's passive storage effect can run.
    live.current = next;
    persistNewDrafts(storageKey,next.drafts);
    update(key,patch);
  }
  function remove(key:string) {
    setShelf(current => {
      if (current.scope !== scope) return current;
      const questions = new Map(current.questions);
      questions.delete(key);
      return {...current, questions, drafts:current.drafts.filter(d=>d.sessionKey!==key), selected:current.selected===key ? null : current.selected};
    });
  }
  return {ready:shelf.scope === scope, drafts, active, questionDrafts, open, openMany, savedImport, markImportSaved, update, checkpoint, remove};
}
