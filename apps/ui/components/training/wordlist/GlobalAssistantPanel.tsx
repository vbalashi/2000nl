"use client";
import React, { useCallback, useRef, useState } from "react";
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
  onPrepareTraining?: (collection: import("./CollectionFromSelection").CreatedCollection, language: string) => void;
  onEditorDraft?: (draft: import("@/lib/platform/personalCardAssistantContract").AssistantEditorDraft, language: string, key:string) => void;
  onOpenCollection: (collection: import("./CollectionFromSelection").CreatedCollection, language: string) => void;
  onSelect: (hit: SourceHit, languageCode: string) => void;
  onPremiumRequired?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
};

export function GlobalAssistantPanel(props: Props) {
  return <AccountChat key={props.userId} {...props} />;
}

function AccountChat({
  active, userId, interfaceLanguage, languageCode, context, onClose, onSelect, onOpenCollection, onPrepareTraining, onEditorDraft,
  onPremiumRequired, destinationLabel, translationLanguage, trainingFacts,
}: Props) {
  const { allowances, refresh } = useAssistantAccess(userId, active);
  const [session] = useState<AssistantSession>(() => new Map());
  const entryId = context?.entryId;
  const [note, setNote] = useState<{entryId: string; text: string; key: string; automatic: boolean} | null>(null);
  const [savedTurns, setSavedTurns] = useState<ReadonlySet<string>>(() => new Set());
  const [manualSaved, setManualSaved] = useState(false);
  const [previousEntry, setPreviousEntry] = useState(entryId);
  if (previousEntry !== entryId) {
    setPreviousEntry(entryId);
    setManualSaved(false);
    setNote(null);
  }

  const catalog = getInterfaceCatalog(interfaceLanguage);
  const language = context?.languageCode || languageCode;
  const notesEnabled = process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true";
  const currentEntry = useRef(entryId);
  currentEntry.current = entryId;
  function openNote(id: string, text: string, key: string, automatic = false) {
    if (id !== currentEntry.current) return;
    if (key !== "manual" && savedTurns.has(key)) return;
    if (key === "manual") setManualSaved(false);
    setNote(previous => previous?.entryId === id ? previous : { entryId: id, text, key, automatic });
  }

  const focusNote = useCallback((element: HTMLDivElement | null) => {
    element?.focus({ preventScroll: true });
  }, []);

  function noteEditor(key: string) {
    if (!notesEnabled || !entryId || note?.entryId !== entryId || note.key !== key) {
      return (key === "manual" ? manualSaved : savedTurns.has(key)) && (
        <p role="status">{catalog.features.personalNote.title} · {catalog.features.personalCard.saved}</p>
      );
    }
    return (
      <div className={s.noteReveal}>
        <div className={s.noteRevealContent}>
          <div className={s.globalNote} tabIndex={-1}
            ref={note.automatic ? undefined : focusNote}>
            <OwnNoteEditor key={entryId} userId={userId} entryId={entryId} locale={interfaceLanguage}
              appendText={note.text} autoFocus={false}
              onClose={() => setNote(null)}
              onSaved={receipt => {
                context?.onNoteSaved?.(receipt);
                if (key === "manual") setManualSaved(true);
                else setSavedTurns(previous => new Set(previous).add(key));
                setNote(null);
              }} />
          </div>
        </div>
      </div>
    );
  }
  const actions = notesEnabled && entryId && (
    <button type="button" className={s.inlineAction} data-global-note disabled={Boolean(note)}
      onClick={() => openNote(entryId, "", "manual")}>
      {catalog.features.personalNote.title}
    </button>
  );
  return (
    <PersonalCardAssistant
      senseKey={language} session={session} word={entryId ? context.word : context?.query ?? ""}
      definition={context?.definition ?? ""} ordinal={1} userId={userId} interfaceLanguage={interfaceLanguage}
      languageCode={language} allowances={allowances} onAllowancesChanged={refresh} onPremiumRequired={onPremiumRequired}
      globalChat={{
        active, context, destinationLabel, translationLanguage, trainingFacts, actions, onOpenCollection, onPrepareTraining, onEditorDraft,
        onSelect: hit => onSelect(hit, language),
        onNote: notesEnabled ? openNote : undefined,
        noteEditor, noteOpen: Boolean(note), savedNoteTurns: savedTurns,
      }}
      onApply={() => {}} onClose={onClose} />
  );
}
