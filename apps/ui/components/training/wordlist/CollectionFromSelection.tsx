"use client";
import { FolderCheck, ChevronRight } from "lucide-react";
import React, { useRef, useState } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import type { SourceHit } from "@/lib/platform/personalCardAssistantContract";
import { copyUuid } from "@/lib/platform/independentEntryCopyContract";
import s from "./personalCardAssistant.module.css";

export type CreatedCollection = { id: string; name: string };

type Props = {
  userId: string; language: string; locale: string; operationId: string;
  entries: SourceHit[]; saved?: CreatedCollection | string; onOpen: (collection: CreatedCollection, language: string) => void; onSaved: (collection: CreatedCollection) => void;
};

export function CollectionFromSelection({userId,language,locale,operationId,entries,saved,onOpen,onSaved}: Props) {
  const catalog = getInterfaceCatalog(locale);
  const labels = catalog.features.personalAssistant;
  const [name,setName] = useState(labels.collectionDefaultName);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const busy = useRef(false);

  const savedName = typeof saved === "string" ? saved : saved?.name;
  async function confirmName(collectionName: string, openAfter: boolean) {
    if (busy.current || !collectionName.trim()) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/library/card-assistant/collection", {
        method:"POST", headers:await authenticatedJsonHeaders(userId),
        body:JSON.stringify({operationId, language, name:collectionName.trim(), entryIds:entries.map(entry=>entry.entryId)}),
      });
      const result = await response.json();
      if (response.ok && copyUuid(result.collectionId)) {
        const collection = { id:result.collectionId, name:collectionName.trim() };
        onSaved(collection);
        if (openAfter) onOpen(collection,language);
      }
      else setError(result.error === "duplicate_user_list" ? catalog.ui.collections.duplicate : catalog.senseCard.collections.failed);
    } catch { setError(catalog.senseCard.collections.failed); }
    finally { busy.current = false; setPending(false); }
  }
  if (savedName) return <div role="status">
    <button className={s.collectionCard} type="button" disabled={pending}
      aria-label={catalog.senseCard.collections.open + " · " + savedName}
      onClick={() => typeof saved === "object" ? onOpen(saved, language) : void confirmName(savedName, true)}>
      <span className={s.collectionIcon}><FolderCheck size={21} aria-hidden="true" /></span>
      <span className={s.collectionText}><strong>{savedName}</strong><small>{catalog.senseCard.collections.open}</small></span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
  return <form className={s.collectionPreview} onSubmit={event=>{event.preventDefault(); void confirmName(name,false);}}>
    <ul>{entries.map(entry=><li key={entry.entryId}><strong>{entry.word}</strong> · {entry.definition}</li>)}</ul>
    <label>{catalog.ui.collections.name}
      <input value={name} onChange={event=>setName(event.target.value)} disabled={pending} maxLength={120} required />
    </label>
    {error && <p role="alert">{error}</p>}
    <ActionButton type="submit" variant="primary" disabled={pending || !name.trim()}>{catalog.senseCard.collections.create}</ActionButton>
  </form>;
}
