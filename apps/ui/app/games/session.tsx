"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Lightbulb, RotateCcw, X } from "lucide-react";
import { PackRecap, type PackSummary } from "./PackRecap";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { SessionHeader } from "@/components/training/v2/TrainingSessionChrome";
import layout from "@/components/training/v2/TrainingSessionLayout.module.css";
import dialog from "@/components/training/library-v2/AuthorEntryArchiveDialog.module.css";
import launch from "@/components/practice/ui/launchAction.module.css";
import { accepts, normalizeAnswer, roundQuestionText, type Item, type Rating, type Round } from "./model";
import { dutchPhrases } from "./dutchPhrases";
import { instruction, sourcePhrase, solution } from "./question";
import type strings from "./en.json";
import { getUiMessages } from "@/lib/uiMessages";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import en from "./session.en.json";
import ru from "./session.ru.json";
import s from "./session.module.css";

type SessionProps = {
  answerPending?: boolean;
  round: Round;
  language: InterfaceLanguage;
  meaningInstruction?: string;
  closeLabel?: string;
  text: typeof strings;
  onAnswer: (question: Item, grade: Rating, value?: string) => void;
  onClose: () => void;
  localRound?: boolean;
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

// The same physical key follows focus between answers, Next and error dialogs.
export function preventRepeatedGameAction(event: React.KeyboardEvent) {
  if (!event.repeat || event.nativeEvent.isComposing) return;
  if (event.key === "Enter" || event.key === "Escape" || (event.key === " " && event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    event.stopPropagation();
  }
}

export function GameSession(props: SessionProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [visibleHeight, setVisibleHeight] = useState<number>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const container = viewportRef.current;
    let pressed: number | undefined;
    let frame = 0;
    const update = () => {
      if (pressed !== undefined) return;
      const reduced = container && viewport.scale === 1 && viewport.height < window.innerHeight - 100;
      const height = reduced
        ? Math.max(0, viewport.offsetTop + viewport.height - container.getBoundingClientRect().top)
        : undefined;
      setVisibleHeight(height);
    };
    // A blur may close the keyboard before a click lands. Keep the action
    // under the pointer until release, even if the viewport has expanded.
    const hold = (event: PointerEvent) => {
      if (event.isPrimary && event.target instanceof Element && event.target.closest("[data-game-actions] button")) {
        pressed = event.pointerId;
      }
    };
    const release = (event: PointerEvent | FocusEvent) => {
      if (pressed === undefined || ("pointerId" in event && event.pointerId !== pressed)) return;
      pressed = undefined;
      frame = requestAnimationFrame(update);
    };
    container?.addEventListener("pointerdown", hold);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", release);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      container?.removeEventListener("pointerdown", hold);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", release);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <div
      ref={viewportRef}
      className={`${layout.main} ${layout.mainApproved} h-full`}
      style={{maxHeight: visibleHeight, boxSizing: "border-box"}}
      onKeyDownCapture={preventRepeatedGameAction}
    >
      <RoundContent {...props} visibleHeight={visibleHeight} />
    </div>
  );
}

function revealControl(body: HTMLElement, field: HTMLElement) {
  const area = body.getBoundingClientRect();
  const bounds = field.getBoundingClientRect();
  const top = Math.max(area.top, window.visualViewport?.offsetTop ?? 0);
  // Leave room for focus outlines and integer scroll positions.
  if (bounds.bottom > area.bottom - 4) body.scrollTop += Math.ceil(bounds.bottom - area.bottom + 4);
  else if (bounds.top < top + 4) body.scrollTop += Math.floor(bounds.top - top - 4);
}

function RoundContent({ answerPending, meaningInstruction, closeLabel, localRound, visibleHeight, packSummary, continueLabel, round, language, text: t, onAnswer, onClose, onRetry, onContinue, returnLabel, summaryNote }: SessionProps & { visibleHeight?: number }) {
  const items = round.questions;
  const copy = language === "ru" ? ru : en;
  const tasks = meaningInstruction ? { ...copy.tasks, meaning: meaningInstruction } : copy.tasks;
  const offset = round.retry ? 0 : round.storyOffset ?? 0;
  const total = round.retry ? items.length : round.storyTotal ?? offset + items.length;
  const [results, setResults] = useState<Answer[]>([]);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const [hint, setHint] = useState(false);
  const [tryAgain, setTryAgain] = useState(false);
  const finalized = useRef(-1);
  const [confirm, setConfirm] = useState<(() => void) | null>(null);
  const navigation = React.useContext(WordGamesContext);
  const guardRoundExit = navigation?.guardRoundExit;
  const next = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const keyboardAdvance = useRef(false);
  const firstOption = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const questionBody = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const lastClick = useRef<{ button: HTMLButtonElement; x: number; y: number; time: number }>();
  function repeatsReplacedButton(event: React.MouseEvent) {
    const last = lastClick.current;
    return last && (!last.button.isConnected || last.button.disabled) &&
      event.timeStamp - last.time < 350 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 20;
  }
  const question = items[index];
  const position = offset + index;
  const answer = results[index];
  const seekSynonym = question?.dictionary && question.skill === "synonym";
  const activeInput = question?.input && !hint;
  const grade = answer?.grade;
  const canHint = question?.input && !!question.options?.length && !hint;
  // Checked answers are already recorded by onAnswer. Only a live draft would be lost.
  const hasDraft = !!draft.trim() && !answer;
  const exit = () => (hasDraft ? setConfirm(() => onClose) : onClose());
  // Contextual games already own a history entry that returns to their source.
  useBackLayer(!!localRound, () => {
    if (!navigation?.pending) exit();
  });
  useEffect(() => {
    const body = questionBody.current;
    if (!body || answer) return;
    const reveal = () => {
      const current = document.activeElement;
      if (!(current instanceof HTMLElement) || !body.contains(current)) return;
      // Preserve the beginning of a new question until the player reaches the controls.
      if ((current === input.current && (visibleHeight !== undefined || input.current.value.length > 0)) ||
          (current.hasAttribute("data-choice") && (hint || body.scrollTop > 0))) {
        revealControl(body, current);
      }
    };
    // WebKit can deliver resize before reflow. A phone may also restore
    // focus after the last resize, when its portrait overlay closes.
    const observer = new ResizeObserver(reveal);
    observer.observe(body);
    if (input.current) observer.observe(input.current);
    for (const region of Array.from(body.children)) observer.observe(region);
    body.addEventListener("focusin", reveal);
    return () => {
      observer.disconnect();
      body.removeEventListener("focusin", reveal);
    };
  }, [visibleHeight, index, answer, hint]);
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
    if (answer) {
      const body = questionBody.current;
      const explanation = feedback.current;
      if (body && explanation) {
        const area = body.getBoundingClientRect();
        const content = explanation.getBoundingClientRect();
        if (content.top < area.top || content.bottom > area.bottom) {
          body.scrollTop += Math.floor(content.top - area.top);
        }
      }
      if (!answerPending) next.current?.focus({ preventScroll: true });
    }
    else if (hint) firstOption.current?.focus();
    // Keep hardware keyboard play continuous without popping up a touch keyboard on tap.
    else if (keyboardAdvance.current || !window.matchMedia?.("(pointer: coarse)").matches) {
      const target = input.current ?? firstOption.current;
      // Read the new question from the beginning. Reveal the field when typing starts.
      if (target) target.focus({ preventScroll: true });
      else card.current?.focus({ preventScroll: true });
    }
    else card.current?.focus({ preventScroll: true });
  }, [answer, answerPending, hint, index]);
  function handleChoiceKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) {
      // The initial focus can be below a long prompt. Show the choice
      // before letting a second key press submit it.
      const body = questionBody.current;
      if (!body) return;
      const area = body.getBoundingClientRect();
      const button = event.target.getBoundingClientRect();
      const clipped = button.height <= area.height
        ? button.top < area.top || button.bottom > area.bottom
        : button.top >= area.bottom || button.bottom <= area.top;
      if (area.height && clipped) {
        event.preventDefault();
        revealControl(body, event.target);
      }
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0 || buttons.length < 2) return;
    event.preventDefault();
    const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.trim().split(/\s+/).length;
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    const distance = vertical && columns < buttons.length ? columns : 1;
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -distance : distance;
    buttons[(current + step + buttons.length) % buttons.length]?.focus();
  }
  function submit(value: string) {
    if (answer || finalized.current === index) return;
    const correct = accepts(question, value);
    // A linked word is one possible synonym. A different guess is a draft,
    // never an attempt, until the learner explicitly reveals the answer.
    if (seekSynonym && value !== "" && !correct) {
      setTryAgain(true);
      input.current?.focus({preventScroll: true});
      input.current?.select();
      return;
    }
    finalized.current = index;
    setTryAgain(false);
    if (seekSynonym && !correct) setDraft("");
    const grade: Rating = !correct ? "miss" : hint ? "hint" : "yes";
    setResults([...results, { grade, value }]);
    if (question.dictionary) onAnswer(question, grade, value);
    else onAnswer(question, grade);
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
            <span lang="nl" dir="auto">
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
    return <div ref={card} tabIndex={-1} data-testid="games-session"
      data-game-session="" className={s.packViewport}
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <PackRecap summary={packSummary} text={t} language={language === "ru" ? "ru" : "en"} round={round}
        correct={items.length - missed.length} onClose={onClose} onContinue={onContinue}>
        {summaryNote}
        {answers}
        {!!missed.length && <button tabIndex={0} type="button" className={launch.secondary} onClick={() => onRetry(missed)}>
          {missed.some(item => item.dictionary) ? t.repair : t.repeat} · {missed.length}
        </button>}
      </PackRecap>
    </div>;
  }
  return (
    <div
      className={`${layout.stack} ${s.session}`}
      data-testid="games-session"
      data-game-session=""
      ref={card}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (!confirm && e.key === "Escape" && !e.nativeEvent.isComposing) {
          // The same Escape would otherwise cancel the newly opened dialog.
          e.preventDefault();
          e.stopPropagation();
          exit();
        }
      }}
    >
      <SessionHeader
        interfaceLanguage={language}
        name={round.title}
        presentation={{ kind: "planned", position, total, fraction: position / total }}
        closeLabel={closeLabel ?? copy.exit}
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
              <button tabIndex={0} className={launch.primary} onClick={() => onRetry(missed)}>
                <RotateCcw size={16} />
                {missed.some(item => item.dictionary) ? t.repair : t.repeat} · {missed.length}
              </button>
            )}
            {onContinue && (
              <button
                tabIndex={0}
                className={!missed.length || round.retry ? launch.primary : launch.secondary}
                onClick={onContinue}
              >
                {round.nextStory ? t.nextStory + " · " + round.nextStory.title : continueLabel ?? t.nextRound}
                <ArrowRight size={16} className="rtl:rotate-180" aria-hidden="true" />
              </button>
            )}
            <button tabIndex={0} className={s.link} onClick={onClose}>
              {returnLabel ?? t.toGames}
            </button>
          </div>
        </section>
      ) : (
        <section
          className={s.question}
          aria-labelledby="task"
          data-testid="game-card"
          onPointerDownCapture={event => {
            // A disabled choice can take focus away from Next without firing a click.
            if (repeatsReplacedButton(event)) event.preventDefault();
          }}
          onMouseDownCapture={event => {
            // Suppress focus transfer on the compatibility mouse event generated by touch.
            if (repeatsReplacedButton(event)) event.preventDefault();
          }}
          onClickCapture={event => {
            // WebKit can report two separate single clicks for the same double tap.
            if (!event.detail) {
              lastClick.current = undefined;
              return;
            }
            if (repeatsReplacedButton(event)) {
              event.preventDefault();
              event.stopPropagation();
              const target = answer ? next.current : hint ? firstOption.current : null;
              target?.focus({ preventScroll: true });
              return;
            }
            const button = event.target instanceof Element && event.target.closest("button");
            lastClick.current = button
              ? { button, x: event.clientX, y: event.clientY, time: event.timeStamp }
              : undefined;
          }}
        >
          {/* A new scroll container cancels momentum from the previous explanation. */}
          <div key={index} ref={questionBody} className={s.questionBody} data-testid="game-card-content" role="region" aria-labelledby="task" tabIndex={0}>
          <Region
            items={items}
            index={index}
            className={s.instruction}
            render={(q, active) => (
              <h2 id={active ? "task" : undefined} aria-live={active ? "polite" : undefined}>
                {instruction(q, tasks, language)}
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
                  <span dir="auto" lang={phrase.cue && /[а-яё]/i.test(phrase.cue) ? language : "nl"}>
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
                  <div className={s.region} dir="ltr" data-testid={active ? "game-phrase" : undefined}>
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
              // A reveal has no rejected text. Hide the empty field and keep
              // the dictionary answer in the phrase and live announcement.
              const revealed = active && seekSynonym && grade === "miss";
              return (
                <div className={s.controlStack}>
                  {q.input && (
                    <div className={!showChoices ? s.field : s.measure} style={showChoices || revealed ? concealed : undefined}>
                      {active && !showChoices && !revealed && (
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
                            tabIndex={answer ? -1 : undefined}
                            placeholder={t.type}
                            data-state={grade}
                            onChange={(event) => {
                              if (questionBody.current) revealControl(questionBody.current, event.currentTarget);
                              setTryAgain(false);
                              setDraft(event.target.value);
                            }}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Enter" &&
                                !event.nativeEvent.isComposing &&
                                !answer && !tryAgain &&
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
                      onKeyDown={handleChoiceKey}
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
                            tabIndex={0}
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
          <div ref={feedback} className={s.feedback} data-testid="game-feedback" role="status" aria-live="polite" aria-atomic="true">
            <Region
              items={items}
              index={index}
              render={(q, active) => (
                <div
                  className={active && (answer || tryAgain) ? s.reason : s.measure}
                  aria-hidden={!active || (!answer && !tryAgain)}
                  style={active && (answer || tryAgain) ? undefined : concealed}
                  data-state={active ? grade : undefined}
                >
                  {active && tryAgain && getUiMessages(language).dictionaryGames.tryAgain}
                  {active && answer && (
                    <span className={s.sr}>
                      {grade === "yes" ? t.success : grade === "hint" ? t.helped : t.fail}. {t.wrong} —{" "}
                      {q.dictionary ? q.answers.join(" / ") : q.answers[0]}.{" "}
                    </span>
                  )}
                  <div className={s.region}>
                    {[q.explain, ...Object.values(q.feedback ?? {})].filter((v): v is string => !!v).map((explanation, i) => {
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
                          <bdi>{dutchPhrases(explanation, q.nlPhrases)}</bdi>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            />
          </div>
          </div>
          {/* WebKit can skip native buttons on Tab unless tabindex is explicit. */}
          <div className={s.bar} data-game-actions="">
            {grade === "hint" && (
              <span className={s.assisted} aria-hidden="true">
                <Lightbulb size={16} />
                {t.helped}
              </span>
            )}
            {!answer && canHint && (
              <button tabIndex={0} className={s.link} onClick={() => setHint(true)}>
                <Lightbulb size={16} />
                {t.hint}
              </button>
            )}
            {!answer && !canHint && (
              <button tabIndex={0} className={s.link} onClick={() => submit("")}>
                {seekSynonym ? t.showAnswer : t.skip}
              </button>
            )}
            {!answer && activeInput && (
              <button tabIndex={0} className={launch.primary} disabled={!draft.trim() || tryAgain} onClick={() => submit(draft)}>
                {t.check}
              </button>
            )}
            {(answer || !activeInput) && (
              <button
                ref={next}
                tabIndex={0}
                className={launch.primary}
                onClick={advance}
                disabled={!answer || answerPending}
                data-testid="game-next"
              >
                {index === items.length - 1 ? t.result : t.next}
                <ArrowRight size={16} className="rtl:rotate-180" aria-hidden="true" />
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
            <button tabIndex={0} className={launch.primary} onClick={() => setConfirm(null)}>
              {copy.stay}
            </button>
            <button tabIndex={0} className={launch.secondary} onClick={() => confirm()}>
              {copy.leave}
            </button>
          </div>
        </DialogSurface>
      )}
    </div>
  );
}
