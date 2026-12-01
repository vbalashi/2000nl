"use client";

import {useEffect, useRef, useState} from "react";
import type {PersonalEditorSnapshot} from "@/lib/training/personalArticleClient";
import type {InitialPersonalSense, PendingPersonalSave, PersonalHeader} from "./PersonalDictionaryEntryDraft";

export type PersonalCardDraft = {
  sessionKey: string;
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

type Shelf = {scope:string; drafts:PersonalCardDraft[]; selected:string|null};

function persistNewDrafts(storageKey:string, drafts:PersonalCardDraft[]) {
  // Existing entries must be re-read under current authorization after a reload.
  const local = drafts.filter(d => !d.anchorEntryId && keepDraft(d));
  try {
    if (local.length) sessionStorage.setItem(storageKey,JSON.stringify(local));
    else sessionStorage.removeItem(storageKey);
  } catch { /* Drafts remain available in the open Library. */ }
}

export function usePersonalCardDrafts(userId:string, language:string) {
  const scope = JSON.stringify([userId, language]);
  const storageKey = "2000nl.personal-card-drafts.v1." + scope;
  const [shelf, setShelf] = useState<Shelf>({scope:"", drafts:[], selected:null});
  useEffect(() => {
    let drafts:PersonalCardDraft[] = [];
    try {
      const stored:unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) drafts = stored.filter(d => d && typeof d.sessionKey==="string" && typeof d.word==="string" && typeof d.definition==="string" && !d.anchorEntryId);
    } catch { /* Browser storage may be unavailable. */ }
    setShelf({scope, drafts, selected:null});
  }, [scope,storageKey]);
  const live = useRef(shelf);
  live.current = shelf;
  useEffect(() => {
    if (shelf.scope===scope) persistNewDrafts(storageKey,shelf.drafts);
  }, [shelf,scope,storageKey]);

  const drafts = shelf.scope===scope ? shelf.drafts : [];
  const active = drafts.find(d=>d.sessionKey===shelf.selected) ?? null;
  function open(draft:PersonalCardDraft) {
    setShelf(current=>{
      if(current.scope!==scope) return current;
      const retained = current.drafts.filter(d=>d.sessionKey===draft.sessionKey || keepDraft(d));
      const existing = retained.some(d=>d.sessionKey===draft.sessionKey);
      return {...current,drafts:existing ? retained : [draft,...retained],selected:draft.sessionKey};
    });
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
    setShelf(current=>current.scope!==scope ? current : {...current,drafts:current.drafts.filter(d=>d.sessionKey!==key),selected:current.selected===key ? null : current.selected});
  }
  return {ready:shelf.scope === scope, drafts, active, open, update, checkpoint, remove};
}
