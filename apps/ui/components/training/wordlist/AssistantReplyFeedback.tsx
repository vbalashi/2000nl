"use client";

import React, { useEffect, useRef, useState } from "react";
import { Mic, Check, X, ThumbsDown, ThumbsUp } from "lucide-react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { IconAction } from "@/components/practice/ui/IconAction";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  assistantFeedbackReasons,
  assistantFeedbackBodyLimit,
  type AssistantFeedbackExchange,
  type AssistantFeedbackJourney,
  type AssistantFeedbackReason,
  type AssistantFeedbackVote,
} from "@/lib/platform/assistantFeedbackContract";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { useAzureDictation } from "@/lib/audio/useAzureDictation";
import s from "./assistantReplyFeedback.module.css";

export function AssistantReplyFeedback({
  replyRef, journey, locale, getHistory, savedVote, onVoted, onAllowancesChanged, onDictationExhausted,
}: {
  replyRef: string;
  journey: AssistantFeedbackJourney;
  locale: OnboardingLanguage;
  getHistory: () => AssistantFeedbackExchange[];
  savedVote?: AssistantFeedbackVote;
  onAllowancesChanged?: () => void;
  onDictationExhausted?: () => void;
  onVoted: (vote: AssistantFeedbackVote) => void;
}) {
  const catalog = getInterfaceCatalog(locale);
  const t = catalog.features.personalAssistant.feedback;
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState<AssistantFeedbackReason>();
  const [comment, setComment] = useState("");
  const [history, setHistory] = useState<ReturnType<typeof getHistory>>();
  const speech = catalog.features.dictation;
  const mic = useAzureDictation(text => {
    setComment(current => [current.trimEnd(), text].filter(Boolean).join(" ").slice(0, 1000));
    onAllowancesChanged?.();
  }, () => {
    onAllowancesChanged?.();
    onDictationExhausted?.();
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const detailsForm = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (formOpen) detailsForm.current?.scrollIntoView?.({ block: "nearest" });
  }, [formOpen]);

  async function send(vote: AssistantFeedbackVote, details = false) {
    setBusy(true);
    setFailed(false);
    try {
      const body = JSON.stringify({
        vote, replyRef,
        ...(details ? { reason, comment } : {}),
        ...(details && history ? { includeHistory: true, history } : {}),
      });
      if (new Blob([body]).size > assistantFeedbackBodyLimit) throw new Error("feedback_failed");
      const response = await fetch("/api/library/card-assistant/feedback", {
        method: "POST",
        headers: await authenticatedJsonHeaders(),
        body,
      });
      if (!response.ok) throw new Error("feedback_failed");
      onVoted(vote);
      if (details || vote === "up") {
        setFormOpen(false);
        setHistory(undefined);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function rate(vote: AssistantFeedbackVote) {
    mic.cancel();
    setFormOpen(vote === "down");
    setHistory(undefined);
    if (vote === savedVote) return;
    setReason(undefined);
    setComment("");
    void send(vote);
  }

  return (
    <div className={s.feedback}>
      <div className={s.rating}>
        <span>{t.prompt}</span>
        <IconAction className={s.vote} label={t.up} title={t.up}
          aria-pressed={savedVote === "up"} disabled={busy} onClick={() => rate("up")}>
          <ThumbsUp size={15} strokeWidth={1.6} aria-hidden="true" />
        </IconAction>
        <IconAction className={s.vote} label={t.down} title={t.down}
          aria-pressed={savedVote === "down"} disabled={busy} onClick={() => rate("down")}>
          <ThumbsDown size={15} strokeWidth={1.6} aria-hidden="true" />
        </IconAction>
        {savedVote && !formOpen && <span role="status">{t.thanks}</span>}
      </div>
      {formOpen && (
        <form ref={detailsForm} className={s.details} onSubmit={event => { event.preventDefault(); if (mic.status === "idle") void send("down", true); }}>
          <fieldset disabled={busy}>
            <legend>{t.details}</legend>
            <div className={s.reasons}>
              {assistantFeedbackReasons[journey].map(item => (
                <button type="button" key={item} aria-pressed={reason === item}
                  onClick={() => setReason(reason === item ? undefined : item)}>{t[item]}</button>
              ))}
            </div>
            <textarea className={s.comment} rows={2} maxLength={1000}
              aria-label={t.comment} placeholder={t.comment} value={comment}
              onChange={event => setComment(event.target.value)} />
            {mic.status === "idle" ? (
              <IconAction label={catalog.features.personalAssistant.mic} disabled={!mic.supported} onClick={() => void mic.toggle()}>
                <Mic size={17} aria-hidden="true" />
              </IconAction>
            ) : (
              <>
                <IconAction label={speech.cancel} onClick={mic.cancel}><X size={17} aria-hidden="true" /></IconAction>
                <IconAction label={speech.stop} disabled={mic.status !== "recording"} onClick={() => void mic.toggle()}>
                  <Check size={17} aria-hidden="true" />
                </IconAction>
              </>
            )}
            {mic.issue && <p role="status">{speech[mic.issue]}</p>}
            <label className={s.consent}>
              <input type="checkbox" checked={Boolean(history)} onChange={event => setHistory(event.target.checked ? getHistory() : undefined)} />
              <span>{t.includeHistory}</span>
            </label>
            <div className={s.actions}>
              <ActionButton onClick={() => { mic.cancel(); setFormOpen(false); setHistory(undefined); }}>{catalog.common.close}</ActionButton>
              <ActionButton type="submit" variant="primary" disabled={mic.status !== "idle"}>{t.submit}</ActionButton>
            </div>
          </fieldset>
        </form>
      )}
      {failed && <p className={s.failed} role="alert">{t.failed}</p>}
    </div>
  );
}
