"use client";

import { useContext, useEffect, useState } from "react";
import { WaitingStars } from "./WaitingStars";
import { gameIcon } from "@/app/games/gameIcons";
import en from "@/app/games/en.json";
import ru from "@/app/games/ru.json";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { useWordMapCopy } from "./copy";
import s from "./wordMap.module.css";

type Coverage = {questions: number; meanings: number; groups: {id: string; count: number}[]};

export function TopicGamePractice({owner, name, ids, defaultLength}: {
  owner: string; name: string; ids: string[]; defaultLength: number;
}) {
  const games = useContext(WordGamesContext);
  const {locale, gamePractice: copy, catalog} = useWordMapCopy();
  const [coverage, setCoverage] = useState<Coverage | "error">();
  const [revision, retry] = useState(0);
  const body = JSON.stringify({ids});
  const available = !!games && ids.length > 0;
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    async function read() {
      const headers = await authenticatedJsonHeaders(owner);
      const response = await fetch("/games/topic", {
        method: "POST", cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        headers, body,
      });
      if (!response.ok) throw new Error("topic_games_unavailable");
      const data: Coverage = await response.json();
      if (!controller.signal.aborted) setCoverage(data);
    }
    void read().catch(() => { if (!controller.signal.aborted) setCoverage("error"); });
    return () => controller.abort();
  }, [available, body, owner, revision]);

  if (!available) return null;
  const labels: Record<string, string> = locale === "ru" ? ru.groups : en.groups;
  const questions = (count: number) => formatPluralMessage(locale, count, copy.questions);
  const round = coverage && coverage !== "error" ? Math.min(coverage.questions, defaultLength) : 0;
  return <section className={s.gamePractice} aria-label={copy.title}>
    <h2>{copy.title}</h2>
    {!coverage ? <p role="status" aria-label={copy.loading}><WaitingStars/></p>
      : coverage === "error" ? <div role="status">
        <p>{copy.unavailable}</p>
        <button type="button" className={s.quiet} onClick={() => { setCoverage(undefined); retry(n => n + 1); }}>{catalog.common.retry}</button>
      </div>
      : !round ? <p>{copy.empty}</p>
      : <>
        <p>{formatMessage(copy.coverage, {questions: questions(coverage.questions), covered: coverage.meanings, total: ids.length})}</p>
        <ul className={s.gameGroups}>
          {coverage.groups.map(group => {
            const Icon = gameIcon(group.id);
            return <li key={group.id}>
              <Icon size={18} aria-hidden />
              <span>{labels[group.id] ?? group.id}</span>
              <small>{questions(group.count)}</small>
            </li>;
          })}
        </ul>
        <button type="button" className={s.gameLaunch} onClick={() => games?.onOpen({kind: "topic", name, ids})}>
          {formatMessage(copy.play, {count: round})}
        </button>
        <p className={s.gameNote}>{copy.note}</p>
      </>}
  </section>;
}
