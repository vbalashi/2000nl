"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { interfaceFormattingLocale, type InterfaceLanguage } from "@/lib/i18n/registry";
import {
  matchesMorphologyAnswer,
  morphologySlotCopyKeys,
  type MorphologyPracticePrompt,
} from "@/lib/training/morphologyPractice";
import styles from "./morphologyPractice.module.css";

type Props = {
  inline?: { open: boolean; setOpen: (open: boolean) => void };
  prompts: readonly MorphologyPracticePrompt[];
  interfaceLanguage: InterfaceLanguage;
  languageCode: string;
};

export function MorphologyPractice(props: Props) {
  if (!props.prompts.length) return null;

  // Invalidate a local attempt if the selected entry or its editorial data changes.
  return <PracticeRun key={JSON.stringify(props.prompts)} {...props} />;
}

function PracticeRun({inline, prompts, interfaceLanguage, languageCode}: Props) {
  const [localOpen, setLocalOpen] = useState(false);
  const { open, setOpen } = inline ?? { open: localOpen, setOpen: setLocalOpen };
  const panelId = useId();
  const toggleId = useId();
  const copy = getInterfaceCatalog(interfaceLanguage).features.dictionaryMorphology;

  function closePractice() {
    setOpen(false);
    document.getElementById(toggleId)?.focus();
  }
  useBackLayer(open, closePractice, 2);

  const toggle = {
    id: toggleId,
    "aria-expanded": open,
    "aria-controls": open ? panelId : undefined,
    onClick: () => setOpen(!open),
  };

  return (
    <div className={inline ? styles.inline : styles.practice} onKeyDown={event => {
      if (event.key === "Escape") {
        if (!open) return;
        event.preventDefault();
        closePractice();
      }
      // Typing or activating a control here must not trigger training shortcuts.
      event.stopPropagation();
    }}>
      {inline ? (
        <button type="button" className={styles.trigger} {...toggle}>
          {copy.practice}
          {open && <X size={14} aria-hidden />}
        </button>
      ) : (
        <ActionButton {...toggle}>{copy.practice}</ActionButton>
      )}
      {open && (
        <section id={panelId} aria-labelledby={toggleId} className={styles.panel}>
          <PracticeQuestions prompts={prompts} interfaceLanguage={interfaceLanguage} languageCode={languageCode} />
        </section>
      )}
    </div>
  );
}

type Feedback = "correct" | "incorrect" | "revealed";

function PracticeQuestions({prompts, interfaceLanguage, languageCode}: Props) {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<Feedback>();
  const inputRef = useRef<HTMLInputElement>(null);
  const completionRef = useRef<HTMLParagraphElement>(null);
  const prompt = prompts[index];
  const inputId = useId();
  const contextId = useId();
  const formId = useId();
  const copy = getInterfaceCatalog(interfaceLanguage).features.dictionaryMorphology;
  const hasPrompt = Boolean(prompt);

  useEffect(() => {
    if (hasPrompt) inputRef.current?.focus();
    else completionRef.current?.focus();
  }, [index, hasPrompt]);

  function moveTo(next: number) {
    setAnswer("");
    setFeedback(undefined);
    setIndex(next);
  }

  if (!prompt) return (
    <div className={styles.completion}>
      <p ref={completionRef} tabIndex={-1}>{copy.complete}</p>
      <ActionButton onClick={() => moveTo(0)}>{copy.repeat}</ActionButton>
    </div>
  );

  const closed = feedback === "correct" || feedback === "revealed";
  const finalPrompt = index === prompts.length - 1;
  const numbers = new Intl.NumberFormat(interfaceFormattingLocale(interfaceLanguage));

  return (
    <form className={styles.question} onSubmit={event => {
      event.preventDefault();
      event.stopPropagation();
      if (closed) moveTo(index + 1);
      else if (answer.trim()) setFeedback(matchesMorphologyAnswer(answer, prompt.answers) ? "correct" : "incorrect");
    }}>
      <div className={styles.header}>
        <p id={formId} className={styles.slot}>{copy.slots[morphologySlotCopyKeys[prompt.slot]]}</p>
        {prompts.length > 1 && <span className={styles.position}>{formatMessage(copy.position, {
          current: numbers.format(index + 1),
          total: numbers.format(prompts.length),
        })}</span>}
      </div>
      <div id={contextId} className={styles.context} lang={languageCode} dir="auto">
        <strong className={styles.lemma}>{prompt.lemma}</strong>
        <p>{prompt.meaning}</p>
        {prompt.context && <p className={styles.condition}>{prompt.context}</p>}
      </div>
      <label htmlFor={inputId} className={styles.label}>{copy.answer}</label>
      <input
        id={inputId}
        ref={inputRef}
        className={styles.input}
        lang={languageCode}
        dir="auto"
        aria-describedby={`${formId} ${contextId}`}
        aria-invalid={feedback === "incorrect" || undefined}
        value={answer}
        readOnly={closed}
        onChange={event => {
          setAnswer(event.target.value);
          setFeedback(undefined);
        }}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
      />
      <div role="status" className={styles.feedback} data-result={feedback}>
        {feedback === "incorrect" && <p>{copy.incorrect}</p>}
        {closed && <>
          <p>{feedback === "correct" ? copy.correct : copy.accepted}</p>
          <p className={styles.answers} lang={languageCode} dir="auto">{prompt.answers.join(" · ")}</p>
        </>}
      </div>
      <div className={styles.actions}>
        <ActionButton type="submit" variant="primary" disabled={!closed && !answer.trim()}>
          {closed ? (finalPrompt ? copy.finish : copy.next) : copy.check}
        </ActionButton>
        {!closed && <ActionButton onClick={() => { setFeedback("revealed"); inputRef.current?.focus(); }}>{copy.reveal}</ActionButton>}
      </div>
    </form>
  );
}
