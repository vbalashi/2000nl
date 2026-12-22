"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, History } from "lucide-react";
import { formatMessage } from "@/lib/i18n/catalog";
import { useWordMapCopy } from "./copy";
import type { WordHistory, WordMapProps } from "./types";
import s from "./entryHistory.module.css";

function date(value: string, now: Date, locale: string, short = false) {
  const day = new Date(value);
  return day.toLocaleDateString(locale, {
    day: "numeric", month: short ? "short" : "long",
    year: day.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

function due(value: string, now: Date, copy: ReturnType<typeof useWordMapCopy>, time: Intl.DateTimeFormat) {
  const text = copy.history;
  const day = new Date(value);
  if (day <= now) return text.due;
  if (day.toDateString() === now.toDateString()) return formatMessage(text.today, { time: time.format(day) });
  return date(value, now, copy.locale, true);
}

function Timeline({ history }: { history: WordHistory }) {
  const copy = useWordMapCopy();
  const text = copy.history;
  const time = new Intl.DateTimeFormat(copy.locale, { hour: "2-digit", minute: "2-digit" });
  const { events, next, more } = history;
  const now = new Date();
  const labels = copy.catalog.ui.trainingHistory.events;
  const grades = [text.marked, labels.review_fail, labels.review_hard, labels.review_success, labels.review_easy];
  return <>
    {more && <p className={s.caption}>{text.recent}</p>}
    {!events.length && <p className={s.caption}>{text.empty}</p>}
    <ol>
      {events.map(({ at, direction, grade }, i) => {
        const day = date(at, now, copy.locale);
        return <li key={i}>
          {(!i || day !== date(events[i-1].at, now, copy.locale)) && <p className={s.day}>{day}</p>}
          <div className={s.event}>
            <time dateTime={at}>{time.format(new Date(at))}</time>
            <span>{direction ? copy[direction] : text.start}</span>
            {direction && <span className={s.grade} data-grade={grade}>{grades[grade ?? 0]}</span>}
          </div>
        </li>;
      })}
    </ol>
    {(next.direct || next.reverse) && <div className={s.next}>
      <p className={s.day}>{text.next}</p>
      {(["direct", "reverse"] as const).map(direction => {
        const value = next[direction];
        return value && <div key={direction}>
          <span>{copy[direction]}</span>
          <time dateTime={value} title={new Date(value).toLocaleString(copy.locale)}>{due(value, now, copy, time)}</time>
        </div>;
      })}
    </div>}
  </>;
}

export function EntryHistory({ id, load, closing }: {
  id: string;
  load: WordMapProps["loadHistory"];
  closing: boolean;
}) {
  const copy = useWordMapCopy();
  const text = copy.history;
  const panel = useId();
  const section = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<WordHistory>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || history || failed || closing) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setFailed(true);
    }, 10000);
    load(id, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.id === id) setHistory(result);
      else setFailed(true);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => window.clearTimeout(timeout));
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [open, history, failed, closing, id, load]);

  useLayoutEffect(() => {
    // Only the open dialog may scroll, never the vocabulary list behind it.
    const host = section.current;
    const dialog = host?.closest("dialog");
    if (!open || !host || !dialog || !(history || failed)) return;
    const area = host.getBoundingClientRect(), box = dialog.getBoundingClientRect();
    const overflow = Math.min(area.bottom - box.bottom + 12, area.top - box.top - 8);
    if (overflow > 0) dialog.scrollTop += overflow;
  }, [open, history, failed]);

  return <div ref={section} className={s.history}>
    <button type="button" className={s.toggle} aria-expanded={open} aria-controls={panel}
      onClick={() => { setOpen(!open); setFailed(false); }}>
      <History size={16} aria-hidden />{text.title}<ChevronDown size={16} aria-hidden />
    </button>
    <div id={panel} hidden={!open} className={s.panel} aria-live="polite">
      {open && (history ? <Timeline history={history} /> : failed ?
        <div className={s.failure}><span>{text.failed}</span>
          <button type="button" onClick={() => setFailed(false)}>{copy.retry}</button>
        </div> : <ReadPlaceholder label={text.loading} className={s.loading} multiline/>)}
    </div>
  </div>;
}
