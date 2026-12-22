"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Lightbulb, RotateCcw, X } from "lucide-react";
import { PackRecap, type PackSummary } from "./PackRecap";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { SessionHeader } from "@/components/training/v2/TrainingSessionChrome";
import layout from "@/components/training/v2/TrainingSessionLayout.module.css";
import dialog from "@/components/training/library-v2/AuthorEntryArchiveDialog.module.css";
import launch from "@/components/practice/ui/launchAction.module.css";
import { accepts, normalizeAnswer, roundQuestionText, type Item, type Language, type Rating, type Round } from "./model";
import { dutchPhrases } from "./dutchPhrases";
import { instruction, sourcePhrase, solution } from "./question";
import type strings from "./en.json";
import en from "./session.en.json";
import ru from "./session.ru.json";
import s from "./session.module.css";

type SessionProps = {
  round: Round;
  language: Language;
  text: typeof strings;
  onAnswer: (question: Item, grade: Rating) => void;
  onClose: () => void;
  returnLabel?: string;
  summaryNote?: React.ReactNode;
  packSummary?: PackSummary;
  continueLabel?: string;
  onRetry: (items: Item[]) => void;
  onContinue?: () => void;
};

type Answer = { grade: Rating; value: string };

// Keep answers out of sight even before a lazy-loaded stylesheet arrives.
// Visibility, unlike display:none, still lets the grid reserve their space.
const concealed = { visibility: "hidden", opacity: 0 } as const;

// Each region measures the whole round at the current width and font size.
// Only the active question is interactive or exposed to assistive technology.
function Region({
  items,
  index,
  className = "",
  render,
}: {
  items: Item[];
  index: number;
  className?: string;
  render: (q: Item, active: boolean) => React.ReactNode;
}) {
  return (
    <div className={s.region + " " + className}>
      {items.map((item, i) => (
        <div
          key={item.id}
          className={i === index ? s.active : s.measure}
          style={i === index ? undefined : concealed}
          aria-hidden={i === index ? undefined : true}
        >
          {render(item, index === i)}
        </div>
      ))}
    </div>
  );
}

export function GameSession(props: SessionProps) {
  return (
    <div className={`${layout.main} ${layout.mainApproved} h-full`}>
      <RoundContent {...props} />
    </div>
  );
}

function RoundContent({ packSummary, continueLabel, round, language, text: t, onAnswer, onClose, onRetry, onContinue, returnLabel, summaryNote }: SessionProps) {
  const items = round.questions;
  const copy = language === "ru" ? ru : en;
  const offset = round.retry ? 0 : round.storyOffset ?? 0;
  const total = round.retry ? items.length : round.storyTotal ?? offset + items.length;
  const [results, setResults] = useState<Answer[]>([]);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const [hint, setHint] = useState(false);
  const [confirm, setConfirm] = useState<(() => void) | null>(null);
  const guardRoundExit = React.useContext(WordGamesContext)?.guardRoundExit;
  const next = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const keyboardAdvance = useRef(false);
  const firstOption = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const question = items[index];
  const position = offset + index;
  const answer = results[index];
  const activeInput = question?.input && !hint;
  const grade = answer?.grade;
  const canHint = question?.input && !!question.options?.length && !hint;
  // Checked answers are already recorded by onAnswer. Only a live draft would be lost.
  const hasDraft = !!draft.trim() && !answer;
  const exit = () => (hasDraft ? setConfirm(() => onClose) : onClose());
  useEffect(() => {
    if (!hasDraft) return;
    const unregister = guardRoundExit?.(leave => setConfirm(() => leave));
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      unregister?.();
      window.removeEventListener("beforeunload", warn);
    };
  }, [hasDraft, guardRoundExit]);
  useEffect(() => {
    if (answer) next.current?.focus({ preventScroll: true });
    else if (hint) firstOption.current?.focus({ preventScroll: true });
    // Keep hardware keyboard play continuous without popping up a touch keyboard on tap.
    else if (input.current && (keyboardAdvance.current || !window.matchMedia?.("(pointer: coarse)").matches))
      input.current.focus({ preventScroll: true });
    else card.current?.focus({ preventScroll: true });
  }, [answer, hint, index]);
  function submit(value: string) {
    if (answer) return;
    const grade: Rating = !accepts(question, value) ? "miss" : hint ? "hint" : "yes";
    setResults([...results, { grade, value }]);
    onAnswer(question, grade);
  }
  function advance(event: React.MouseEvent<HTMLButtonElement>) {
    if (!answer) return;
    keyboardAdvance.current = event.detail === 0;
    setDraft("");
    setHint(false);
    if (index + 1 === items.length && !round.retry) packSummary?.onFinish();
    setIndex(index + 1);
  }
  const missed = items.filter((_, i) => results[i]?.grade !== "yes");
  const answers = !question && (
    <div className={s.results}>
      {items.map((q, i) => {
        const { before, after } = roundQuestionText(q, round);
        const r = results[i];
        return (
          <div className={s.resultRow} key={q.id}>
            <span lang="nl">
              {before}
              <strong>{solution(q, r.value, before, after)}</strong>
              {after}
            </span>
            <small data-state={r.grade}>
              {r.grade === "yes" ? (
                <Check size={18} aria-label={t.success} />
              ) : r.grade === "hint" ? (
                t.helped
              ) : (
                t.fail
              )}
            </small>
          </div>
        );
      })}
    </div>
  );
  if (!question && !round.retry && packSummary) {
    return <div ref={card} tabIndex={-1} data-testid="games-session" className={s.packViewport}
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <PackRecap summary={packSummary} text={t} language={language} round={round}
        correct={items.length - missed.length} onClose={onClose} onContinue={onContinue}>
        {answers}
        {!!missed.length && <button type="button" className={launch.secondary} onClick={() => onRetry(missed)}>
          {t.repeat} · {missed.length}
        </button>}
      </PackRecap>
    </div>;
  }
  return (
    <div
      className={`${layout.stack} ${s.session}`}
      data-testid="games-session"
      ref={card}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (!confirm && e.key === "Escape" && !e.nativeEvent.isComposing) exit();
      }}
    >
      <SessionHeader
        interfaceLanguage={language}
        name={round.title}
        presentation={{ kind: "planned", position, total, fraction: position / total }}
        closeLabel={copy.exit}
        onClose={exit}
      />
      {!question ? (
        <section className={s.result}>
          <p className={s.kicker}>{round.retry ? t.retryDone : items.length < total ? t.storyPartDone : t.roundDone}</p>
          <h2>
            {items.length - missed.length} / {items.length} {t.independent}
          </h2>
          {summaryNote}
          {answers}
          <div className={s.resultActions}>
            {!!missed.length && !round.retry && (
              <button className={launch.primary} onClick={() => onRetry(missed)}>
                <RotateCcw size={16} />
                {t.repeat} · {missed.length}
              </button>
            )}
            {onContinue && (
              <button
                className={!missed.length || round.retry ? launch.primary : launch.secondary}
                onClick={onContinue}
              >
                {round.nextStory ? t.nextStory + " · " + round.nextStory.title : continueLabel ?? t.nextRound}
                <ArrowRight size={16} />
              </button>
            )}
            <button className={s.link} onClick={onClose}>
              {returnLabel ?? t.toGames}
            </button>
          </div>
        </section>
      ) : (
        <section className={s.question} aria-labelledby="task" data-testid="game-card">
          <Region
            items={items}
            index={index}
            className={s.instruction}
            render={(q, active) => (
              <h2 id={active ? "task" : undefined} aria-live={active ? "polite" : undefined}>
                {instruction(q, copy.tasks)}
              </h2>
            )}
          />
          <div className={s.reading} lang="nl">
            <Region
              items={items}
              index={index}
              className={s.cue}
              render={(q) => {
                const phrase = roundQuestionText(q, round);
                return (
                  <span lang={phrase.cue && /[а-яё]/i.test(phrase.cue) ? language : "nl"}>
                    {sourcePhrase(q.skill, phrase)}
                  </span>
                );
              }}
            />
            <Region
              items={items}
              index={index}
              className={s.phrase}
              render={(q, active) => {
                const { before, after } = roundQuestionText(q, round);
                const show = active && !!answer;
                const correct = solution(q, show ? answer.value : "", before, after);
                return (
                  <div className={s.region} data-testid={active ? "game-phrase" : undefined}>
                    <div>
                      {before}
                      <span className={s.blank} data-filled={show}>
                        <span className={s.fill}>{show ? correct : "…"}</span>
                      </span>
                      {after}
                    </div>
                    {/* Reserve wrapped lines without sizing the visible gap to the answer. */}
                    <div aria-hidden="true" className={s.measure} style={concealed}>
                      {before}
                      <span className={s.blank} style={{ width: Math.max(...q.answers.map(v => v.length)) + "ch" }}>
                        …
                      </span>
                      {after}
                    </div>
                  </div>
                );
              }}
            />
          </div>
          <Region
            items={items}
            index={index}
            className={s.controls}
            render={(q, active) => {
              const choices = q.options ?? [];
              const showChoices = !q.input || (active && hint);
              const large = choices.some((choice) => choice.length > 10);
              return (
                <div className={s.controlStack}>
                  {q.input && (
                    <div className={!showChoices ? s.field : s.measure} style={showChoices ? concealed : undefined}>
                      {active && !showChoices && (
                        <>
                          <input
                            ref={input}
                            aria-label={t.type}
                            autoCapitalize="none"
                            autoComplete="off"
                            spellCheck={false}
                            lang="nl"
                            value={draft}
                            maxLength={96}
                            readOnly={!!answer}
                            placeholder={t.type}
                            data-state={grade}
                            onChange={(event) => setDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Enter" &&
                                !event.nativeEvent.isComposing &&
                                !answer &&
                                draft.trim()
                              ) {
                                event.preventDefault();
                                submit(draft);
                              }
                            }}
                          />
                          {answer && (grade === "miss" ? <X size={18} /> : <Check size={18} />)}
                        </>
                      )}
                    </div>
                  )}
                  {!!choices.length && (
                    <div
                      aria-hidden={!showChoices}
                      style={showChoices ? undefined : concealed}
                      className={s.choices + " " + (!showChoices ? s.measure : "")}
                      data-columns={large ? 1 : choices.length === 4 ? 2 : choices.length}
                    >
                      {choices.map((v, i) => {
                        const good = active && answer && accepts(q, v);
                        const bad = active && answer && !good && v === answer.value;
                        return (
                          <button
                            key={i}
                            ref={active && i === 0 ? firstOption : undefined}
                            lang="nl"
                            disabled={!active || !showChoices || !!answer}
                            data-choice=""
                            data-state={good ? "yes" : bad ? "miss" : undefined}
                            onClick={() => submit(v)}
                          >
                            {v}
                            {good ? (
                              <Check size={15} aria-label={t.success} />
                            ) : bad ? (
                              <X size={15} aria-label={t.fail} />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }}
          />
          <div className={s.feedback} role="status" aria-live="polite" aria-atomic="true">
            <Region
              items={items}
              index={index}
              render={(q, active) => (
                <div
                  className={active && answer ? s.reason : s.measure}
                  aria-hidden={!active || !answer}
                  style={active && answer ? undefined : concealed}
                  data-state={active ? grade : undefined}
                >
                  {active && answer && (
                    <span className={s.sr}>
                      {grade === "yes" ? t.success : grade === "hint" ? t.helped : t.fail}. {t.wrong} —{" "}
                      {q.answers[0]}.{" "}
                    </span>
                  )}
                  <div className={s.region}>
                    {[q.explain, ...Object.values(q.feedback ?? {})].map((explanation, i) => {
                      const value = active && answer ? normalizeAnswer(answer.value) : "";
                      const message =
                        q.feedback && Object.hasOwn(q.feedback, value) ? q.feedback[value] : q.explain;
                      const visible = !!answer && active && message === explanation;
                      return (
                        <div
                          key={i}
                          className={visible ? undefined : s.measure}
                          aria-hidden={!visible}
                          style={visible ? undefined : concealed}
                        >
                          {dutchPhrases(explanation, q.nlPhrases)}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            />
          </div>
          <div className={s.bar}>
            {grade === "hint" && (
              <span className={s.assisted} aria-hidden="true">
                <Lightbulb size={16} />
                {t.helped}
              </span>
            )}
            {!answer && canHint && (
              <button className={s.link} onClick={() => setHint(true)}>
                <Lightbulb size={16} />
                {t.hint}
              </button>
            )}
            {!answer && !canHint && (
              <button className={s.link} onClick={() => submit("")}>
                {t.skip}
              </button>
            )}
            {!answer && activeInput && (
              <button className={launch.primary} disabled={!draft.trim()} onClick={() => submit(draft)}>
                {t.check}
              </button>
            )}
            {(answer || !activeInput) && (
              <button
                ref={next}
                className={launch.primary}
                onClick={advance}
                disabled={!answer}
                data-testid="game-next"
              >
                {index === items.length - 1 ? t.result : t.next}
                <ArrowRight size={16} />
              </button>
            )}
          </div>
        </section>
      )}
      {confirm && (
        <DialogSurface
          className={`${dialog.dialog} ${s.dialog}`}
          lang={language}
          aria-labelledby="exit-title"
          aria-describedby="exit-body"
          onDismiss={() => setConfirm(null)}
        >
          <h2 className={dialog.title} id="exit-title">{copy.confirmExit}</h2>
          <p className={dialog.body} id="exit-body">{copy.discard}</p>
          <div className={dialog.actions}>
            <button className={launch.primary} onClick={() => setConfirm(null)}>
              {copy.stay}
            </button>
            <button className={launch.secondary} onClick={() => confirm()}>
              {copy.leave}
            </button>
          </div>
        </DialogSurface>
      )}
    </div>
  );
}
