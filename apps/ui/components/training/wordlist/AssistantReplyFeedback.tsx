"use client";

import React, { useEffect, useRef, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { IconAction } from "@/components/practice/ui/IconAction";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  assistantFeedbackBodyLimit,
  type AssistantFeedbackExchange,
  type AssistantFeedbackVote,
} from "@/lib/platform/assistantFeedbackContract";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { DictationComposer } from "@/components/practice/ui/DictationComposer";
import { useAzureDictation } from "@/lib/audio/useAzureDictation";
import s from "./assistantReplyFeedback.module.css";

export function AssistantReplyFeedback({
  active = true, replyRef, locale, getHistory, savedVote, onVoted, onAllowancesChanged, onDictationExhausted,
}: {
  active?: boolean;
  replyRef: string;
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
  const [comment, setComment] = useState("");
  const [includeHistory, setIncludeHistory] = useState(true);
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

  const cancelDictation = mic.cancel;
  useEffect(() => {
    if (!active) cancelDictation();
  }, [active, cancelDictation]);

  async function send(vote: AssistantFeedbackVote, details = false) {
    setBusy(true);
    setFailed(false);
    try {
      const history = details && includeHistory ? getHistory() : undefined;
      const body = JSON.stringify({
        vote, replyRef,
        ...(details ? { comment } : {}),
        ...(history?.length ? { includeHistory: true, history } : {}),
      });
      if (new Blob([body]).size > assistantFeedbackBodyLimit) throw new Error("feedback_failed");
      const response = await fetch("/api/library/card-assistant/feedback", {
        method: "POST",
        headers: await authenticatedJsonHeaders(),
        body,
      });
      if (!response.ok) throw new Error("feedback_failed");
      onVoted(vote);
      if (details || vote === "up") setFormOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function rate(vote: AssistantFeedbackVote) {
    mic.cancel();
    setFormOpen(vote === "down");
    if (!formOpen) setIncludeHistory(true);
    if (vote === savedVote) return;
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
            <DictationComposer
              input={{
                className: s.comment,
                rows: 2,
                maxLength: 1000,
                "aria-label": t.comment,
                placeholder: t.comment,
                value: comment,
                onChange: event => setComment(event.currentTarget.value),
              }}
              dictation={mic}
              speech={speech}
              recordLabel={catalog.features.personalAssistant.mic}
            />
            <label className={s.consent}>
              <input type="checkbox" checked={includeHistory} onChange={event => setIncludeHistory(event.target.checked)} />
              <span>{t.includeHistory}</span>
            </label>
            <div className={s.actions}>
              <ActionButton onClick={() => { mic.cancel(); setFormOpen(false); }}>{catalog.common.close}</ActionButton>
              <ActionButton type="submit" variant="primary" disabled={mic.status !== "idle"}>{t.submit}</ActionButton>
            </div>
          </fieldset>
        </form>
      )}
      {failed && <p className={s.failed} role="alert">{t.failed}</p>}
    </div>
  );
}
