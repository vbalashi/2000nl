"use client";

import React, { useId, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import launch from "@/components/practice/ui/launchAction.module.css";
import type strings from "./en.json";
import { questionText, type Item, type Language } from "./model";
import type { Progress } from "./progress";
import { dutchPhrases } from "./dutchPhrases";
import { instruction, solution, sourcePhrase } from "./question";
import en from "./session.en.json";
import ru from "./session.ru.json";
import s from "./games.module.css";

type Entry = Progress["difficult"][string];
type Filter = "all" | Entry["status"];

function ReviewQuestion({ item, status, language, text: t }: {
  item: Item;
  status: Entry["status"];
  language: Language;
  text: typeof strings;
}) {
  const [shown, setShown] = useState(false);
  const phraseId = useId();
  // Progress identifies a question, not the exact wording or the answer submitted.
  const phrase = questionText(item, false);
  const { cue, before, after } = phrase;
  return (
    <li className={s.reviewItem}>
      <div className={s.reviewHeader}>
        <span className={status === "miss" ? s.miss : s.hint}>
          {status === "miss" ? t.fail : t.helped}
        </span>
        <button type="button" className={s.textButton} aria-expanded={shown}
          aria-describedby={phraseId} onClick={() => setShown(!shown)}>
          {shown ? t.hideAnswer : t.showAnswer}
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>
      <p>{instruction(item, (language === "ru" ? ru : en).tasks, language)}</p>
      {cue && (
        <p className={s.reviewCue} lang={/[а-яё]/i.test(cue) ? language : "nl"}>
          {sourcePhrase(item.skill, phrase)}
        </p>
      )}
      <p className={s.reviewPrompt} id={phraseId} lang="nl" aria-live="polite">
        {before}<strong>{shown ? (item.dictionary ? item.answers.join(" / ") : solution(item, "", before, after)) : "…"}</strong>{after}
      </p>
      {shown && item.explain && <p className={s.explanation}>{dutchPhrases(item.explain, item.nlPhrases)}</p>}
    </li>
  );
}

export function ReviewList({ entries, items, language, text: t, onReview, limit = defaultSessionLength }: {
  limit?: number;
  entries: Entry[];
  items: Record<string, Item>;
  language: Language;
  text: typeof strings;
  onReview: (entries: Entry[]) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const mixed = entries.some(({ status }) => status === "miss") && entries.some(({ status }) => status === "hint");
  const visible = mixed && filter !== "all" ? entries.filter(({ status }) => status === filter) : entries;
  if (!entries.length) return <p className={s.note}>{t.hardEmpty}</p>;
  return (
    <>
      {mixed && (
        <SegmentedControl label={t.difficult} standard>
          {(["all", "miss", "hint"] as const).map((value) => (
            <button type="button" key={value} className={s.reviewFilter}
              aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value === "all" ? t.all : value === "miss" ? t.misses : t.hints}
            </button>
          ))}
        </SegmentedControl>
      )}
      <ul className={s.list + " " + s.reviewList} key={mixed ? filter : "all"}>
        {visible.map(({ id, status }) => (
          <ReviewQuestion key={id} item={items[id]} status={status} text={t} language={language} />
        ))}
      </ul>
      <p className={s.note}>{t.hardNote}</p>
      <button type="button" className={launch.secondary} onClick={() => onReview(visible)}>
        <RotateCcw size={16} aria-hidden="true" />
        {t.repair} · {Math.min(visible.length, limit)}
      </button>
    </>
  );
}
