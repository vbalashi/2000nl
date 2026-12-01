"use client";
import React, { useState } from "react";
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
  translationLanguage: string | null;
  context: GlobalAssistantContext | null;
  onClose: () => void;
  onSelect: (hit: SourceHit, languageCode: string) => void;
  onPremiumRequired?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
};

export function GlobalAssistantPanel(props: Props) {
  return <AccountChat key={props.userId} {...props} />;
}

function AccountChat({
  active, userId, interfaceLanguage, languageCode, context, onClose, onSelect,
  onPremiumRequired, destinationLabel, translationLanguage,
}: Props) {
  const { allowances, refresh } = useAssistantAccess(userId, active);
  const [session] = useState<AssistantSession>(() => new Map());
  const entryId = context?.entryId;
  const [note, setNote] = useState<{entryId: string; text: string} | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [previousEntry, setPreviousEntry] = useState(entryId);
  if (previousEntry !== entryId) {
    setPreviousEntry(entryId);
    setSaved(null);
    setNote(null);
  }

  const catalog = getInterfaceCatalog(interfaceLanguage);
  const language = context?.languageCode || languageCode;
  const notesEnabled = process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true";
  function openNote(id: string, text: string) {
    if (id !== entryId || note) return;
    setSaved(null);
    setNote({ entryId: id, text });
  }

  let actions: React.ReactNode = null;
  if (notesEnabled && entryId) {
    actions = note?.entryId === entryId ? (
      <div className={s.globalNote}>
        <OwnNoteEditor key={entryId} userId={userId} entryId={entryId} locale={interfaceLanguage}
          appendText={note.text}
          onClose={() => setNote(null)}
          onSaved={() => {
            context.onNoteSaved?.();
            setSaved(entryId);
            setNote(null);
          }} />
      </div>
    ) : (
      <div>
        <button type="button" className={s.inlineAction} data-global-note onClick={() => openNote(entryId, "")}>
          {catalog.features.personalNote.title}
        </button>
        {saved === entryId && <span role="status">{catalog.features.personalCard.saved}</span>}
      </div>
    );
  }
  return (
    <PersonalCardAssistant
      senseKey={language} session={session} word={entryId ? context.word : context?.query ?? ""}
      definition={context?.definition ?? ""} ordinal={1} userId={userId} interfaceLanguage={interfaceLanguage}
      languageCode={language} allowances={allowances} onAllowancesChanged={refresh} onPremiumRequired={onPremiumRequired}
      globalChat={{
        active, context, destinationLabel, translationLanguage, actions,
        onSelect: hit => onSelect(hit, language),
        onNote: notesEnabled && !note ? openNote : undefined,
      }}
      onApply={() => {}} onClose={onClose} />
  );
}
