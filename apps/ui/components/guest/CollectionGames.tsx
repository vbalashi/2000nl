"use client";

import React, { useEffect, useRef, useState } from "react";
import { GameSession } from "@/app/games/session";
import { prepareQuestion, type Item, type Round } from "@/app/games/model";
import en from "@/app/games/en.json";
import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { interfaceFormattingLocale } from "@/lib/i18n/registry";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import type { DailyExerciseAllowance } from "@/lib/training/dailyExerciseAllowance";
import theme from "@/components/practice/ui/practiceTheme.module.css";

type Batch = {
  completed: number;
  questions: { id: string; word: string; definition: string }[] | null;
  choices: string[] | null;
  allowance: DailyExerciseAllowance | null;
};

export function CollectionGames({
  slug,
  title,
  returnLabel,
  close,
  login,
}: {
  slug: string;
  title: string;
  returnLabel?: string;
  close: () => void;
  login: () => void;
}) {
  const language = useInterfaceLanguage();
  const { common, features, onboarding, ui } = getInterfaceCatalog(language);
  const copy = features.guestGames;
  const { gamePractice } = features.wordProgress.map;
  const backLabel = returnLabel ?? ui.trainingSession.back;
  const url = "/api/guest/" + slug + "/games";
  const [batch, setBatch] = useState<Batch>();
  const [round, setRound] = useState<Round>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [generation, reload] = useState(0);
  const [elapsedReset, setElapsedReset] = useState<string>();
  const activeLoad = useRef<AbortSignal>();
  useEffect(() => {
    const controller = new AbortController();
    activeLoad.current = controller.signal;
    void (async () => {
      try {
        const options = { cache: "no-store", signal: controller.signal } as const;
        let result = await fetch(url, options);
        // A tab can stay open across the 04:00 UTC trial cookie reset.
        // Recheck publication before requesting a new batch. Never replay answers.
        if (result.status === 401 && !controller.signal.aborted) {
          const admission = await fetch("/api/guest/" + slug, options);
          if (controller.signal.aborted) return;
          if (admission.status === 401) return login();
          if (!admission.ok) throw new Error();
          result = await fetch(url, options);
        }
        if (controller.signal.aborted) return;
        if (result.status === 401) return login();
        if (!result.ok) throw new Error();
        const data: Batch = await result.json();
        if (controller.signal.aborted) return;
        setBatch(data);
        if (!data.questions) return;
        const words = [...new Set([...data.questions.map((q) => q.word), ...(data.choices ?? [])])];
        const questions = data.questions.map(({ id, word, definition }, index) =>
          prepareQuestion({
            id,
            key: id,
            word,
            skill: "meaning",
            task: "",
            cue: definition,
            prompt: "___",
            options: [word, words[(index + 1) % words.length], words[(index + 2) % words.length]],
            answers: [word],
            explain: definition,
          }),
        );
        setRound({ title, questions, alternate: false, retry: false });
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [generation, url, slug, title, login]);

  function refresh() {
    setFailed(false);
    setBatch(undefined);
    setRound(undefined);
    reload((n) => n + 1);
  }
  async function submit(item: Item) {
    // Keep the write alive on exit, but only its original round can act on the receipt.
    const owner = activeLoad.current;
    if (!owner || owner.aborted || !batch || round?.retry || pending) return;
    setPending(true);
    try {
      const result = await fetch(url, {
        method: "POST",
        cache: "no-store",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ step: batch.completed + 1, cardId: item.id }),
      });
      if (owner.aborted) return;
      if (result.status === 401 && batch.allowance && Date.now() >= Date.parse(batch.allowance.resetsAt)) return refresh();
      if (result.status === 401) return login();
      if (result.status === 409) return refresh();
      if (!result.ok) throw new Error();
      const receipt: Batch = await result.json();
      if (!owner.aborted) setBatch(receipt);
    } catch {
      if (!owner.aborted) setFailed(true);
    } finally {
      if (!owner.aborted) setPending(false);
    }
  }

  const reset = batch?.allowance?.remaining === 0 && batch.allowance.resetsAt;
  const readyToStart = !!reset && elapsedReset === reset;
  const note = reset && !readyToStart && formatMessage(copy.reset, {
    time: new Intl.DateTimeFormat(interfaceFormattingLocale(language), {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(reset)),
  });
  useEffect(() => {
    if (!reset || readyToStart) return;
    // The server checks the next batch on Start. Keep results and local corrections intact.
    const timer = window.setTimeout(() => setElapsedReset(reset), Math.max(0, Date.parse(reset) - Date.now()));
    return () => clearTimeout(timer);
  }, [reset, readyToStart]);
  return (
    <div
      className={theme.theme + " flex h-dvh flex-col bg-[var(--practice-canvas)] px-4 py-3"}
      data-colour-mode="app"
    >
      {round && !failed ? (
        <GameSession
          key={generation + String(round.retry)}
          language={language}
          text={{
            ...en,
            next: onboarding.buttons.next,
            success: features.dictionaryMorphology.correct,
            skip: copy.skip,
            wrong: copy.wrong,
            fail: copy.fail,
            repeat: copy.repeat,
            result: copy.result,
            roundDone: copy.roundDone,
            retryDone: copy.retryDone,
            independent: copy.independent,
            nextRound: copy.nextRound,
          }}
          meaningInstruction={copy.choose}
          closeLabel={ui.trainingSession.closeSession}
          round={round}
          answerPending={pending}
          onAnswer={submit}
          onClose={close}
          returnLabel={backLabel}
          onRetry={(questions) =>
            setRound({ ...round, questions: questions.map(prepareQuestion), retry: true })
          }
          onContinue={note ? undefined : refresh}
          continueLabel={copy.nextRound}
          summaryNote={
            note && (
              <p role="status">
                {copy.limit}. {note}
              </p>
            )
          }
        />
      ) : (
        <section className="m-auto max-w-sm space-y-4 rounded-2xl bg-[var(--practice-surface)] p-6 text-center">
          <h2 role="status" className="text-xl font-semibold">
            {failed ? gamePractice.unavailable : note ? copy.limit : readyToStart ? copy.title : gamePractice.loading}
          </h2>
          {note && <p>{note}</p>}
          {(failed || readyToStart) && (
            <button className="min-h-12 w-full" onClick={refresh}>
              {failed ? common.retry : copy.start}
            </button>
          )}
          <button
            className="min-h-12 w-full rounded-xl bg-[var(--practice-accent)] text-[var(--practice-on-accent)]"
            onClick={close}
          >
            {backLabel}
          </button>
        </section>
      )}
    </div>
  );
}
