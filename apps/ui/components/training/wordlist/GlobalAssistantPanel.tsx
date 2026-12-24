"use client";
import React, { useLayoutEffect, useRef, useState } from "react";
import { OwnNoteEditor } from "@/components/library/notes/OwnNoteEditor";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { AssistantAllowanceKind } from "@/lib/platform/assistantAllowanceContract";
import type { SourceHit } from "@/lib/platform/personalCardAssistantContract";
import type { GlobalAssistantContext } from "./GlobalAssistantContext";
import { PersonalCardAssistant, type AssistantSession } from "./PersonalCardAssistant";
import { useAssistantAccess } from "./useAssistantAccess";
import s from "./personalCardAssistant.module.css";

type Props = {
  active: boolean;
  userId: string;
  interfaceLanguage: OnboardingLanguage;
  languageCode: string;
  destinationLabel: string;
  trainingFacts?: React.RefObject<import("@/lib/platform/personalCardAssistantContract").TrainingScreenFacts | null>;
  translationLanguage: string | null;
  context: GlobalAssistantContext | null;
  onClose: () => void;
  onOpenFeedback?: (text: string) => void;
  onEditTraining?: (trainingId: string) => void;
  onPrepareTraining?: (collection: import("./CollectionFromSelection").CreatedCollection, language: string) => void;
  onEditorDrafts?: (drafts: import("@/lib/platform/personalCardAssistantContract").AssistantEditorDraft[], language: string, key: string, target?: import("@/lib/platform/personalCardAssistantContract").DraftImportCollection) => boolean | void;
  onEditorDraft?: (draft: import("@/lib/platform/personalCardAssistantContract").AssistantEditorDraft, language: string, key:string) => void;
  onOpenDictionary?: (match: import("@/lib/platform/personalCardAssistantContract").AssistantDictionaryMatch) => void;
  onOpenCollection: (collection: import("./CollectionFromSelection").CreatedCollection, language: string) => void;
  onSelect: (hit: SourceHit, languageCode: string) => void;
  onPremiumRequired?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
};

export function GlobalAssistantPanel(props: Props) {
  return <AccountChat key={props.userId} {...props} />;
}

function AccountChat({
  active, userId, interfaceLanguage, languageCode, context, onClose, onSelect, onOpenDictionary, onOpenCollection, onPrepareTraining, onEditTraining, onEditorDraft, onEditorDrafts, onOpenFeedback,
  onPremiumRequired, destinationLabel, translationLanguage, trainingFacts,
}: Props) {
  const { allowances, refresh } = useAssistantAccess(userId, active);
  const [session] = useState<AssistantSession>(() => new Map());
  const entryId = context?.entryId;
  const [note, setNote] = useState<{entryId: string; text: string; key: string; automatic: boolean} | null>(null);
  const [savedTurns, setSavedTurns] = useState<ReadonlySet<string>>(() => new Set());
  const [previousEntry, setPreviousEntry] = useState(entryId);
  if (previousEntry !== entryId) {
    setPreviousEntry(entryId);
    setNote(null);
  }

  const catalog = getInterfaceCatalog(interfaceLanguage);
  const language = context?.languageCode || languageCode;
  const notesEnabled = process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true";
  const currentEntry = useRef(entryId);
  currentEntry.current = entryId;
  function openNote(id: string, text: string, key: string, automatic = false) {
    if (id !== currentEntry.current) return;
    if (savedTurns.has(key)) return;
    setNote(previous => previous?.entryId === id ? previous : { entryId: id, text, key, automatic });
  }

  const noteReveal = useRef<HTMLDivElement>(null);
  const noteBody = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const reveal = noteReveal.current;
    const element = noteBody.current;
    if (!element || !reveal || note?.automatic) return;
    element.focus({ preventScroll: true });
    // Keep the requested editor visible as the disclosure opens and its note loads.
    const show = () => {
      if (document.activeElement === element) reveal.scrollIntoView?.({ block: "nearest", behavior: "instant" });
    };
    show();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(show);
    observer.observe(reveal);
    return () => observer.disconnect();
  }, [note]);

  function noteEditor(key: string) {
    if (!notesEnabled || !entryId || note?.entryId !== entryId || note.key !== key) {
      return savedTurns.has(key) && (
        <p role="status">{catalog.features.personalNote.title} · {catalog.features.personalCard.saved}</p>
      );
    }
    return (
      <div ref={noteReveal} className={s.noteReveal}>
        <div className={s.noteRevealContent}>
          <div className={s.globalNote} tabIndex={-1}
            ref={noteBody}>
            <OwnNoteEditor key={entryId} userId={userId} entryId={entryId} locale={interfaceLanguage}
              active={active} appendText={note.text} autoFocus={false}
              onClose={() => setNote(null)}
              onSaved={receipt => {
                context?.onNoteSaved?.(receipt);
                setSavedTurns(previous => new Set(previous).add(key));
                setNote(null);
              }} />
          </div>
        </div>
      </div>
    );
  }
  return (
    <PersonalCardAssistant
      senseKey={language} session={session} word={context?.word || context?.query || ""}
      definition={context?.definition ?? ""} ordinal={1} userId={userId} interfaceLanguage={interfaceLanguage}
      languageCode={language} allowances={allowances} onAllowancesChanged={refresh} onPremiumRequired={onPremiumRequired}
      globalChat={{
        active, context, destinationLabel, translationLanguage, trainingFacts, onOpenDictionary, onOpenCollection, onPrepareTraining, onEditTraining, onEditorDraft, onEditorDrafts, onOpenFeedback,
        onSelect: hit => onSelect(hit, language),
        onNote: notesEnabled ? openNote : undefined,
        noteEditor, noteOpen: Boolean(note), savedNoteTurns: savedTurns,
      }}
      onApply={() => {}} onClose={onClose} />
  );
}
