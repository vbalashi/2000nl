"use client";
import { useRef, useState } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import type { SourceHit } from "@/lib/platform/personalCardAssistantContract";
import { copyUuid } from "@/lib/platform/independentEntryCopyContract";
import s from "./personalCardAssistant.module.css";

export type CreatedCollection = { id: string; name: string };

type Props = {
  userId: string; language: string; locale: string; operationId: string;
  entries: SourceHit[]; saved?: CreatedCollection; onSaved: (collection: CreatedCollection) => void;
};

export function CollectionFromSelection({userId,language,locale,operationId,entries,saved,onSaved}: Props) {
  const catalog = getInterfaceCatalog(locale);
  const labels = catalog.features.personalAssistant;
  const [name,setName] = useState(labels.collectionDefaultName);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const busy = useRef(false);

  async function create() {
    if (busy.current || saved || !name.trim()) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/library/card-assistant/collection", {
        method:"POST", headers:await authenticatedJsonHeaders(userId),
        body:JSON.stringify({operationId, language, name:name.trim(), entryIds:entries.map(entry=>entry.entryId)}),
      });
      const result = await response.json();
      if (response.ok && copyUuid(result.collectionId)) onSaved({id:result.collectionId, name:name.trim()});
      else setError(result.error === "duplicate_user_list" ? catalog.ui.collections.duplicate : catalog.senseCard.collections.failed);
    } catch { setError(catalog.senseCard.collections.failed); }
    finally { busy.current = false; setPending(false); }
  }
  if (saved) return <p role="status">{formatMessage(labels.collectionCreated,{name:saved.name})}</p>;
  return <form className={s.collectionPreview} onSubmit={event=>{event.preventDefault(); void create();}}>
    <ul>{entries.map(entry=><li key={entry.entryId}><strong>{entry.word}</strong> · {entry.definition}</li>)}</ul>
    <label>{catalog.ui.collections.name}
      <input value={name} onChange={event=>setName(event.target.value)} disabled={pending} maxLength={120} required />
    </label>
    {error && <p role="alert">{error}</p>}
    <ActionButton type="submit" variant="primary" disabled={pending || !name.trim()}>{catalog.senseCard.collections.create}</ActionButton>
  </form>;
}
