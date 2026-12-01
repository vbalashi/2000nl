"use client";
import { FolderCheck } from "lucide-react";
import React, { useRef, useState } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import {
  parseCollectionAdditionReceipt, type CollectionAdditionPreview, type CollectionAdditionReceipt,
} from "@/lib/platform/personalCardAssistantContract";
import { formatUiMessage } from "@/lib/uiMessages";
import { AssistantDestinationCard } from "./AssistantDestinationCard";
import type { CreatedCollection } from "./CollectionFromSelection";
import s from "./personalCardAssistant.module.css";

export type CollectionAdditionSubmission = {collectionId: string; entryIds: string[]; choices: Record<number, string>};
type Props = {
  userId: string;
  operationId: string;
  language: string;
  locale: string;
  preview: CollectionAdditionPreview;
  submitted?: CollectionAdditionSubmission;
  receipt?: CollectionAdditionReceipt;
  onSubmit: (value: CollectionAdditionSubmission) => void;
  onSaved: (receipt: CollectionAdditionReceipt) => void;
  onOpen: (collection: CreatedCollection, language: string) => void;
};

export function CollectionAddition({
  userId, operationId, language, locale, preview, submitted, receipt, onSubmit, onSaved, onOpen,
}: Props) {
  const catalog = getInterfaceCatalog(locale);
  const t = catalog.features.personalAssistant;
  const [target, setTarget] = useState(preview.selectedCollectionId ?? "");
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const collection = preview.collections.find(item => item.id === (receipt?.collectionId ?? submitted?.collectionId ?? target));
  const owned = preview.collections.filter(item => item.ownership === "owned");
  const count = (status: string) => preview.rows.filter(row => row.status === status).length;
  const effectiveChoices = submitted?.choices ?? choices;
  const chosen = preview.rows.flatMap((row, index) =>
    (row.candidates.length === 1 ? row.candidates : row.candidates.filter(hit => hit.entryId === effectiveChoices[index]))
      .map(hit => hit.entryId));
  const entryIds = [...new Set(chosen)];
  const skipped = Object.values(effectiveChoices).filter(choice => choice === "skip").length;
  const unresolved = preview.rows.filter((row, index) => row.candidates.length > 1 && !effectiveChoices[index]).length;
  const missing = count("missing");
  const unavailable = count("unavailable");

  async function save() {
    const selection = submitted ?? (collection && {collectionId:collection.id, entryIds, choices});
    if (busy.current || !selection?.entryIds.length || (!submitted && unresolved)) return;
    busy.current = true;
    setPending(true);
    setError("");
    onSubmit(selection);
    try {
      const response = await fetch("/api/library/card-assistant/collection/add", {
        method:"POST", headers:await authenticatedJsonHeaders(userId),
        body:JSON.stringify({operationId, language, collectionId:selection.collectionId, entryIds:selection.entryIds}),
      });
      const result = await response.json();
      const saved = response.ok && parseCollectionAdditionReceipt(result, selection.collectionId, selection.entryIds.length);
      if (saved) onSaved(saved);
      else setError(result?.error === "collection_audience_confirmation_required"
        ? t.collectionAddShared : catalog.senseCard.collections.failed);
    } catch { setError(catalog.senseCard.collections.failed); }
    finally { busy.current = false; setPending(false); }
  }

  const meanings = <ul>{preview.rows.map((row, index) => {
    const choice = effectiveChoices[index] ?? "";
    const selected = row.candidates.find(hit => hit.entryId === choice);
    return <li key={index}>
      <strong lang={language}>{row.term}</strong>
      {row.status !== "found" ? <> · {row.status === "missing" ? t.collectionAddMissing
        : row.status === "duplicate" ? t.collectionAddDuplicate : t.collectionAddUnavailable}</>
        : row.candidates.length === 1 ? <> · <span lang={language}>{row.candidates[0].definition}</span></>
        : <>
          {!receipt && <select aria-label={formatUiMessage(t.collectionAddChooseMeaning, {word:row.term})}
            value={choice} disabled={Boolean(submitted)}
            onChange={event => setChoices(previous => ({...previous, [index]:event.target.value}))}>
            <option value="" disabled>{formatUiMessage(t.collectionAddChooseMeaning, {word:row.term})}</option>
            {row.candidates.map(hit => <option key={hit.entryId} value={hit.entryId}>{hit.definition} · {hit.dictionary}</option>)}
            <option value="skip">{t.collectionAddSkip}</option>
          </select>}
          {selected && <> · <span lang={language}>{selected.definition}</span></>}
        </>}
    </li>;
  })}</ul>;

  return <div className={s.collectionPreview}>
    {preview.estimatedA2 && <p>{t.collectionAddEstimated}</p>}
    {receipt && collection ? <div role="status">
      <p>{formatUiMessage(t.collectionAddReceipt, {added:receipt.addedCount, existing:receipt.existingCount})}</p>
      <AssistantDestinationCard icon={FolderCheck} title={collection.name} action={catalog.senseCard.collections.open}
        onClick={() => onOpen(collection, language)} />
    </div> : <>
      {owned.length > 0 && <label>{catalog.ui.collections.name}
        <select value={collection?.id ?? ""} disabled={Boolean(submitted) || pending} onChange={event => setTarget(event.target.value)}>
          <option value="" disabled>{t.collectionAddChooseTarget}</option>
          {owned.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {!owned.length && <p>{preview.collections.length ? t.collectionAddReadOnly : t.collectionAddNoTarget}</p>}
    </>}
    {missing + unavailable > 0 && <p>{formatUiMessage(t.collectionAddMisses, {missing, unavailable})}</p>}
    {unavailable > 0 && <p>{t.collectionAddRetrySearch}</p>}
    {preview.rows.length === 1 ? meanings : <details open={preview.rows.length <= 10 || unresolved > 0 ? true : undefined}>
      <summary>{formatUiMessage(t.collectionAddDetails, {
        ready:submitted?.entryIds.length ?? entryIds.length, duplicates:count("duplicate") + chosen.length - entryIds.length,
        unresolved, skipped,
      })}</summary>
      {meanings}
    </details>}
    {error && <p role="alert">{error}</p>}
    {!receipt && owned.length > 0 && <ActionButton type="button" variant="primary"
      disabled={pending || !collection || !(submitted?.entryIds.length ?? entryIds.length) || (!submitted && unresolved > 0)}
      onClick={() => void save()}>{t.collectionAddConfirm}</ActionButton>}
  </div>;
}
