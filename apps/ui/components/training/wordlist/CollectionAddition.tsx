"use client";
import { FolderCheck } from "lucide-react";
import React, { useId, useRef, useState } from "react";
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
  onMissingMeaning?: (word: string, meaning: string, language: string) => void;
  onSubmit: (value: CollectionAdditionSubmission) => void;
  onSaved: (receipt: CollectionAdditionReceipt) => void;
  onOpen: (collection: CreatedCollection, language: string) => void;
};

export function CollectionAddition({
  userId, operationId, language, locale, preview, submitted, receipt, onSubmit, onSaved, onOpen, onMissingMeaning,
}: Props) {
  const catalog = getInterfaceCatalog(locale);
  const t = catalog.features.personalAssistant;
  const [target, setTarget] = useState(preview.selectedCollectionId ?? "");
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const fieldId = useId();
  const [missingTerm, setMissingTerm] = useState("");
  const [description, setDescription] = useState("");
  const owned = preview.collections.filter(item => item.ownership === "owned");
  const collectionId = receipt?.collectionId ?? submitted?.collectionId ?? (owned.length === 1 ? owned[0].id : target);
  const collection = owned.find(item => item.id === collectionId);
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

  const meanings = <ul className={s.additionMeanings}>{preview.rows.map((row, index) => {
    const choice = effectiveChoices[index] ?? "";
    const selected = row.candidates.find(hit => hit.entryId === choice);
    const definition = row.candidates.length === 1 ? row.candidates[0].definition : selected?.definition;
    const alternative = onMissingMeaning && !submitted && !receipt && (row.status === "found" || row.status === "missing") && (
      missingTerm === row.term ? <div className={s.additionAlternative}>
        <label>{t.missingMeaningQuestion}
          <input value={description} maxLength={500} autoFocus onChange={event => setDescription(event.target.value)} />
        </label>
        <button type="button" className={s.inlineAction} disabled={!description.trim()}
          onClick={() => onMissingMeaning(row.term,description.trim(),language)}>{t.similar}</button>
      </div> : <button type="button" className={s.inlineAction}
        onClick={() => {setMissingTerm(row.term); setDescription("");}}>{t.missingMeaningAction}</button>
    );
    if (row.candidates.length > 1 && !receipt) {
      const severalSources = new Set(row.candidates.map(hit => hit.dictionaryId)).size > 1;
      return <li key={index}>
        <fieldset className={s.additionChoices} disabled={Boolean(submitted)}>
          <legend>{formatUiMessage(t.collectionAddChooseMeaning, {word:row.term})}</legend>
          {row.candidates.map(hit => <label className={s.additionOption} key={hit.entryId}>
            <input type="radio" name={`${fieldId}-meaning-${index}`} value={hit.entryId}
              checked={choice === hit.entryId}
              onChange={() => setChoices(previous => ({...previous, [index]:hit.entryId}))} />
            <span><span lang={language}>{hit.definition}</span>
              {severalSources && <small>{hit.dictionary}</small>}
            </span>
          </label>)}
          {preview.rows.length > 1 && <label className={`${s.additionOption} ${s.additionSkip}`}>
            <input type="radio" name={`${fieldId}-meaning-${index}`} checked={choice === "skip"}
              onChange={() => setChoices(previous => ({...previous, [index]:"skip"}))} />
            <span>{t.collectionAddSkip}</span>
          </label>}
        </fieldset>
        {alternative}
      </li>;
    }
    const status = row.status === "missing" ? t.collectionAddMissing
      : row.status === "duplicate" ? t.collectionAddDuplicate
      : row.status === "unavailable" ? t.collectionAddUnavailable : t.collectionAddSkip;
    return <li className={s.additionMeaning} key={index}>
      <strong lang={language}>{row.term}</strong>
      {definition ? <span lang={language}>{definition}</span> : <small>{status}</small>}
      {alternative}
    </li>;
  })}</ul>;

  return <div className={s.collectionAddition}>
    {preview.estimatedA2 && <p>{t.collectionAddEstimated}</p>}
    {receipt && collection && <div className={s.additionResult} role="status">
      <p>{formatUiMessage(t.collectionAddReceipt, {added:receipt.addedCount, existing:receipt.existingCount})}</p>
      <AssistantDestinationCard icon={FolderCheck} title={collection.name} action={catalog.senseCard.collections.open}
        onClick={() => onOpen(collection, language)} />
    </div>}
    {missing + unavailable > 0 && <p>{formatUiMessage(t.collectionAddMisses, {missing, unavailable})}</p>}
    {unavailable > 0 && <p>{t.collectionAddRetrySearch}</p>}
    {preview.rows.length === 1 ? meanings : <details open={preview.rows.length <= 10 || unresolved > 0 ? true : undefined}>
      <summary>{formatUiMessage(t.collectionAddDetails, {
        ready:submitted?.entryIds.length ?? entryIds.length, duplicates:count("duplicate") + chosen.length - entryIds.length,
        unresolved, skipped,
      })}</summary>
      {meanings}
    </details>}
    {!receipt && (owned.length > 1 && !submitted ? (
      <fieldset className={s.additionChoices}>
        <legend>{t.collectionAddChooseTarget}</legend>
        {owned.map(item => <label className={s.additionOption} key={item.id}>
          <input type="radio" name={`${fieldId}-collection`} value={item.id}
            checked={target === item.id} onChange={() => setTarget(item.id)} />
          <span>{item.name}</span>
        </label>)}
      </fieldset>
    ) : collection ? (
      <div className={s.additionTarget}><FolderCheck size={17} aria-hidden="true" />
        <span><small>{catalog.ui.collections.name}</small><strong>{collection.name}</strong></span>
      </div>
    ) : <p>{preview.collections.length ? t.collectionAddReadOnly : t.collectionAddNoTarget}</p>)}
    {error && <p role="alert">{error}</p>}
    {!receipt && owned.length > 0 && <ActionButton type="button" variant="primary"
      disabled={pending || !collection || !(submitted?.entryIds.length ?? entryIds.length) || (!submitted && unresolved > 0)}
      onClick={() => void save()}>{t.collectionAddConfirm}</ActionButton>}
  </div>;
}
