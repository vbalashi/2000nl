"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { CorruptLocalRecovery } from "@/components/library/sharing/CorruptLocalRecovery";
import { fetchUserLists } from "@/lib/training/listService";
import { isLibraryId } from "@/lib/platform/wordsKnown";
import { ChoiceSelect } from "@/components/library/organization/ChoiceSelect";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { IconAction } from "@/components/practice/ui/IconAction";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { publishPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import {
  prepareWordsKnown, wordsKnownReceipt,
  type WordsKnownAction, type WordsKnownDirection, type WordsKnownPreview, type WordsKnownRequest,
} from "@/lib/platform/wordsKnownClient";
import { formatUiCount, formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import s from "./wordsKnown.module.css";

type Selection = Omit<WordsKnownRequest, "action" | "directions">;
type Journal = { planId: string; action: WordsKnownAction; operation: "confirm" | "undo" };
type Notice =
  | { kind: "pending"; journal: Journal }
  | { kind: "committed" | "undone"; journal: Journal; count: number; skipped:number; knownAfter:number; meaningCount:number }
  | { kind: "expired" | "changed" | "storage" | "limit" | "unavailable" };

function parseJournal(raw: string): Journal {
  const value = JSON.parse(raw);
  if (!isLibraryId(value?.planId) ||
      !["mark", "remove"].includes(value.action) || !["confirm", "undo"].includes(value.operation)) {
    throw new Error("invalid_journal");
  }
  return value;
}

function readJournal(key: string) {
  const raw = sessionStorage.getItem(key);
  return raw === null ? null : parseJournal(raw);
}

function validJournal(raw: string) {
  try { parseJournal(raw); return true; } catch { return false; }
}

/** Keep the receipt outside the selection. A successful write can empty its own filter. */
export function WordsKnownFlow({userId, language, selection, action, source, onClose, onChanged, onInvalidated}: {
  userId: string; language: OnboardingLanguage; selection: Selection;
  action: WordsKnownAction | null; source: string;
  onClose: () => void; onChanged: () => void; onInvalidated: () => void;
}) {
  const ui = getUiMessages(language);
  const copy = ui.wordsKnown;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(0);
  const [storageError, setStorageError] = useState(false);
  const writing = useRef(false);
  const epoch = useRef(0);
  const key = "words-known-confirm:" + encodeURIComponent(userId);
  useEffect(() => {
    const tracker = epoch;
    try {
      const journal = readJournal(key);
      if (journal) setNotice({kind:"pending", journal});
    } catch { setNotice({kind:"storage"}); }
    return () => { tracker.current++; };
  }, [key]);

  const invalidate = (kind:"changed" | "limit" | "unavailable") => {
    onClose();
    setNotice({kind});
    onInvalidated();
  };

  const perform = async (journal: Journal, recovery?: "read" | "retry") => {
    if (writing.current) return;
    const generation = epoch.current;
    try {
      const existing = readJournal(key);
      if (existing && (existing.planId !== journal.planId || existing.operation !== journal.operation)) {
        setNotice({kind:"pending", journal:existing});
        onClose();
        return;
      }
      if (!recovery) {
        sessionStorage.setItem(key, JSON.stringify(journal));
        if (readJournal(key)?.planId !== journal.planId) throw new Error("storage");
      }
    } catch {
      if (action) setStorageError(true);
      else setNotice({kind:"storage"});
      return;
    }
    writing.current = true;
    setBusy(true);
    setStorageError(false);
    const pending = () => {
      onClose();
      setNotice({kind:"pending", journal});
    };
    try {
      let receipt = await wordsKnownReceipt(userId, journal.planId, recovery ? "read" : journal.operation);
      if (generation !== epoch.current) return;
      if (recovery === "retry" && (journal.operation === "confirm" ? receipt.status === "pending" : receipt.status === "committed")) {
        receipt = await wordsKnownReceipt(userId, journal.planId, journal.operation);
        if (generation !== epoch.current) return;
      }
      if (receipt.status === "pending" ||
          (journal.operation === "undo" && receipt.status === "committed")) {
        pending();
        return;
      }
      sessionStorage.removeItem(key);
      onClose();
      if (receipt.status === "committed" || receipt.status === "undone") {
        setNotice({kind:receipt.status, journal, count:receipt.changedMeaningCount, skipped:receipt.protectedDirectionCount,
          knownAfter:receipt.knownAfter, meaningCount:receipt.meaningCount});
        publishPlatformV2CardStateChanged();
        onChanged();
      } else setNotice({kind:"expired"});
    } catch (error) {
      if (generation !== epoch.current) return;
      if (error instanceof Error && (error.message === "selection_unavailable" || error.message === "selection_too_broad")) {
        sessionStorage.removeItem(key);
        invalidate(error.message === "selection_unavailable" ? "unavailable" : "limit");
      } else if (error instanceof Error && error.message === "selection_changed") {
        sessionStorage.removeItem(key);
        if (action) setStale(value => value + 1);
        else invalidate("changed");
      } else pending();
    } finally {
      writing.current = false;
      if (generation === epoch.current) setBusy(false);
    }
  };

  useEffect(() => {
    if (!action) { setStale(0); setStorageError(false); }
    else if (notice?.kind === "pending") onClose();
  }, [action,notice,onClose]);

  const dismiss = () => {
    if (writing.current) return;
    setStorageError(false);
    setStale(0);
    onClose();
  };
  const noticeText = notice && ("count" in notice
    ? formatUiMessage(notice.kind === "undone" ? copy.undone : notice.journal.action === "mark" ? copy.marked : copy.removed, {
        meanings:formatUiCount(language,notice.count,ui.librarySearch,"meaningCount"),
      })
    : notice.kind === "limit" ? copy.limit : notice.kind === "unavailable" ? ui.library.materialUnavailable :
      notice.kind === "expired" ? copy.expired : notice.kind === "changed" ? ui.wordsBulk.changed :
      notice.kind === "storage" ? ui.collectionComposition.storage : ui.collectionComposition.pending);
  return <>
    {action && notice?.kind !== "pending" && <Preview
      key={action} {...{userId, language, selection, action, source, stale, busy, storageError}}
      onInvalidated={invalidate} onClose={dismiss} onConfirm={planId => void perform({planId, action, operation:"confirm"})}/>}
    {action && <CorruptLocalRecovery scopeKey={userId} storageKey={key} valid={validJournal}
      verify={async signal => {await fetchUserLists(userId,selection.language);signal.throwIfAborted();}}
      trigger={userId} locale={language} onClose={dismiss} onReset={() => {setStorageError(false);setNotice(null);}}/>}
    {notice && <div className={s.notice} data-words-receipt>
      <span role="status">{busy ? ui.trainingSession.knownChoice.saving : noticeText}
        {!busy && notice.kind === "undone" && notice.skipped > 0 &&
          <><br/>{formatUiMessage(copy.protected,{count:new Intl.NumberFormat(language).format(notice.skipped)})}</>}
        {!busy && notice.kind === "committed" && notice.journal.action === "mark" &&
          notice.knownAfter < notice.meaningCount && <><br/>{formatUiMessage(copy.outcome,{
            count:new Intl.NumberFormat(language).format(notice.knownAfter),
          })}</>}
      </span>
      {notice.kind === "committed" && <button type="button" disabled={busy}
        onClick={() => void perform({...notice.journal,operation:"undo"})}>{ui.trainingSession.undo}</button>}
      {notice.kind === "pending" ? <>
        <button type="button" disabled={busy} onClick={() => void perform(notice.journal,"read")}>
          {getInterfaceCatalog(language).features.personalNote.check}
        </button>
        <button type="button" disabled={busy} onClick={() => void perform(notice.journal,"retry")}>{ui.wordsBulk.retryConfirmed}</button>
      </> : <button type="button" disabled={busy} aria-label={ui.library.closeEntry}
        onClick={() => setNotice(null)}><X size={16} aria-hidden="true"/></button>}
    </div>}
  </>;
}

const direct = "word-to-definition";
const reverse = "definition-to-word";
type Choice = "both" | WordsKnownDirection;

function Preview({userId, language, selection, action, source, stale, busy, storageError, onClose, onConfirm, onInvalidated}: {
  userId: string; language: OnboardingLanguage; selection: Selection; action: WordsKnownAction;
  source: string; stale: number; busy: boolean; storageError: boolean;
  onClose: () => void; onConfirm: (planId:string) => void;
  onInvalidated: (kind:"changed" | "unavailable") => void;
}) {
  const ui = getUiMessages(language);
  const copy = ui.wordsKnown;
  const mark = action === "mark";
  const [direction, setDirection] = useState<Choice>("both");
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState<{key:string; plan?:WordsKnownPreview; error?:string}>();
  const request = JSON.stringify({...selection, action, directions: direction === "both" ? [direct,reverse] : [direction]});
  const key = JSON.stringify([userId, request, stale, retry]);
  const titleId = React.useId();
  useEffect(() => {
    const controller = new AbortController();
    prepareWordsKnown(userId, JSON.parse(request), controller.signal).then(plan => {
      if (!controller.signal.aborted) setResponse({key,plan});
    }).catch(error => {
      if (!controller.signal.aborted) setResponse({key,error:error instanceof Error ? error.message : "unknown"});
    });
    return () => controller.abort();
  }, [userId, key, request]);
  const plan = response?.key === key ? response.plan : undefined;
  const error = response?.key === key ? response.error : undefined;
  // A stale plan can be recomputed, but a missing selected or excluded
  // article cannot. Reauthorize the source instead of retrying the same IDs.
  useEffect(() => {
    if (error === "selection_changed" || error === "selection_unavailable") {
      onInvalidated(error === "selection_changed" ? "changed" : "unavailable");
    }
  }, [error, onInvalidated]);
  const number = (count:number) => new Intl.NumberFormat(language).format(count);
  const label = mark ? direction === "both" ? copy.confirmMark : copy.confirmSingle : copy.confirmRemove;
  const confirm = plan && plan.changedDirectionCount
    ? formatUiMessage(label,{meanings:formatUiCount(language,plan.changedMeaningCount,ui.librarySearch,"meaningCount")})
    : plan ? copy.unchanged : mark ? ui.cardActions.known : copy.remove;

  return <DialogSurface className={s.dialog} onDismiss={onClose} aria-labelledby={titleId} lang={language}>
    <header>
      <span><bdi>{source}</bdi>{plan && <> · {formatUiCount(language,plan.articleCount,ui.librarySearch,"articleCount")}</>}</span>
      <IconAction label={ui.builder.closeDialog} disabled={busy} onClick={onClose}><X size={18}/></IconAction>
    </header>
    <h2 id={titleId}>{mark ? copy.markTitle : copy.removeTitle}</h2>
    <div className={s.direction}>
      <ChoiceSelect locale={language} label={ui.builder.direction} value={direction} disabled={busy}
        options={[{id:"both",label:copy.both},{id:direct,label:ui.trainingSession.knownChoice.direct},{id:reverse,label:ui.trainingSession.knownChoice.reverse}]}
        onChange={value => {
          if (value === direction) return;
          // Even a quick A → B → A must await the new authoritative count.
          setRetry(version => version + 1);
          setDirection(value as Choice);
        }}/>
    </div>
    {stale > 0 && <p role="alert">{ui.wordsBulk.changed}</p>}
    {storageError && <p role="alert">{ui.collectionComposition.storage}</p>}
    <div className={s.summary} aria-live="polite">
      {plan ? <>
        <dl>
          <div><dt>{copy.matching}</dt><dd>{number(plan.meaningCount)}</dd></div>
          <div><dt>{mark ? direction === "both" ? copy.already : copy.alreadySingle : copy.stillKnown}</dt>
            <dd>{number(mark ? plan.knownInDirection : plan.knownAfter)}</dd></div>
          <div><dt>{copy.change}</dt><dd>{number(plan.changedDirectionCount)}</dd></div>
          <div><dt>{mark ? copy.toMark : copy.toRemove}</dt><dd>{number(plan.changedMeaningCount)}</dd></div>
        </dl>
        {mark && <p>{formatUiMessage(copy.outcome,{count:number(plan.knownAfter)})}</p>}
        {plan.protectedDirectionCount > 0 && <p>{formatUiMessage(copy.protected,{count:number(plan.protectedDirectionCount)})}</p>}
      </> : error ? <div role="alert">
        {error === "selection_too_broad" ? copy.limit : error === "selection_changed" ? ui.wordsBulk.changed :
          error === "selection_unavailable" ? ui.library.materialUnavailable : ui.wordsBulk.failed}
        <ActionButton onClick={() => setRetry(value => value + 1)}>{ui.library.retry}</ActionButton>
      </div> : <ReadPlaceholder label={ui.wordsBulk.loading} multiline/>}
    </div>
    <p>{mark ? copy.markHelp : copy.removeHelp}</p>
    <footer>
      <ActionButton disabled={busy} onClick={onClose}>{ui.builder.cancel}</ActionButton>
      <ActionButton variant="primary" className={s.confirm} disabled={busy || !plan?.changedDirectionCount}
        onClick={() => { if (plan?.changedDirectionCount) onConfirm(plan.planId); }}>
        {busy ? ui.trainingSession.knownChoice.saving : confirm}
      </ActionButton>
    </footer>
  </DialogSurface>;
}
