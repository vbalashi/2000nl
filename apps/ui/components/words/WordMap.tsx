"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, LibraryBig, Play, RotateCw, X } from "lucide-react";
import { formatPluralMessage } from "@/lib/i18n/catalog";
import Image from "next/image";
import { CollectionOutline } from "@/components/library/catalog/CollectionOutline";
import { SettingsHelp } from "@/components/practice/settings/SettingsHelp";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { EntryHistory } from "./EntryHistory";
import { WaitingStars } from "./WaitingStars";
import { Sky } from "./WordSky";
import { GoalPicker } from "./GoalPicker";
import { isKnownMeaning } from "./types";
import type { WordEntry, WordGlimpseProps, WordLevel, WordMapProps, WordTopic } from "./types";
import { useWordMapCopy, type getWordMapCopy } from "./copy";
import s from "./wordMap.module.css";

type Copy = ReturnType<typeof getWordMapCopy>;

function Track({ count, total }: { count: number; total: number }) {
  return <span aria-hidden className={s.track}><i style={{ width: total ? count / total * 100 + "%" : 0 }} /></span>;
}

export function WordGlimpse({ goal, collection, onOpen, onRetry }: WordGlimpseProps) {
  const copy = useWordMapCopy();
  const loading = !goal && !collection && !onRetry;
  const progress = collection ? { label: copy.learning, count: collection.started, total: collection.total }
    : goal && { label: copy.known, count: goal.known, total: goal.total };
  return (
    <button type="button" className={s.glimpse} onClick={onOpen ?? onRetry} lang={copy.locale}
      disabled={loading} aria-busy={loading} title={onRetry ? copy.refreshFailed : undefined}>
      <svg aria-hidden className={s.emblem} width="48" height="40" viewBox="0 0 48 40">
        <path d="M3 26 14 15 26 20 34 8 44 14 M26 20 30 32 41 28" fill="none" stroke="currentColor" strokeOpacity=".62" strokeWidth="1.1" />
        {[[3, 26], [14, 15], [34, 8], [44, 14], [30, 32], [41, 28]].map(([x, y], i) =>
          <circle key={i} cx={x} cy={y} r={i === 2 ? 2.45 : 1.75} fill="currentColor" />)}
        <path d="M26 12Q26 20 34 20Q26 20 26 28Q26 20 18 20Q26 20 26 12" fill="currentColor" />
      </svg>
      <span className={s.label}>
        <strong>{copy.title}</strong>
        {collection ? <span lang={collection.language}>{collection.title}</span>
          : <span>{goal ? copy.goalLabel(goal.label) : onRetry ? copy.retry : <ReadPlaceholder label={copy.loadingMap} inline/>}</span>}
      </span>
      {progress && <>
        <span className={s.gauge}>
          <strong>{progress.label} {copy.count(progress.count, progress.total)}</strong>
          <Track count={progress.count} total={progress.total} />
        </span>
        <ChevronRight aria-hidden size={17} />
      </>}
      {onRetry && <RotateCw className={s.retryIcon} aria-hidden size={17} />}
    </button>
  );
}

function MeaningStar({ entry }: { entry: WordEntry }) {
  const copy = useWordMapCopy();
  const known = isKnownMeaning(entry);
  const oneDirection = !known && (entry.direct >= 2 || entry.reverse >= 2);
  const started = entry.direct > 0 || entry.reverse > 0;
  const label = known ? copy.both : oneDirection ? copy.oneDirection : started ? copy.learning : copy.states[0];
  const star = "M15 4 Q16.4 14.6 27 16 Q16.4 17.4 15 28 Q13.6 17.4 3 16 Q13.6 14.6 15 4Z";
  return (
    <svg role="img" aria-label={label} width="20" height="20" viewBox="0 0 32 32"
      className={s.meaningStar} data-state={known ? "known" : started ? "learning" : "new"}>
      <title>{known ? label : copy.progressHint}</title>
      <path d={star} fill="currentColor" fillOpacity={known ? 1 : started ? .18 : .06}
        stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5" />
      {oneDirection && <path fill="currentColor" d="M15 4Q13.6 14.6 3 16Q13.6 17.4 15 28Z" />}
      {started && !oneDirection && !known && <circle cx="15" cy="16" r="2.3" fill="currentColor" />}
      {known && <path d="M25 1Q25.6 5.4 30 6Q25.6 6.6 25 11Q24.4 6.6 20 6Q24.4 5.4 25 1" fill="currentColor" />}
    </svg>
  );
}

function MeaningSources({ topics, collections = [] }: WordEntry) {
  const copy = useWordMapCopy();
  if (!topics.length && !collections.length) return null;
  return (
    <footer className={s.membership}>
      {topics.length > 0 && <div>
        <span>{topics.length === 1 ? copy.inSelection : copy.inSelections}</span>
        <ul>{topics.map(topic => <li key={topic.id}>
          <TopicOutline slug={topic.slug} /><bdi>{topic.title}</bdi>
        </li>)}</ul>
      </div>}
      {collections.length > 0 && <div>
        <span>{collections.length === 1 ? copy.collection : copy.collections}</span>
        <ul>{collections.map((name, i) => <li key={i}><bdi>{name}</bdi></li>)}</ul>
      </div>}
    </footer>
  );
}

function Illustration({ src, credit, attribution }: {
  src?: string;
  credit?: WordEntry["illustrationCredit"];
  attribution: Pick<ReturnType<typeof useWordMapCopy>, "illustrationAuthor" | "illustrationLicense" | "illustrationChanges">;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (src && src === failedSrc) return null;
  return <figure className={s.illustration}>
    <div className={s.illustrationFrame}>
      {src ? <Image alt="" width={192} height={192} src={src} unoptimized onError={() => setFailedSrc(src)} />
        : <WaitingStars />}
    </div>
    {src && credit && <figcaption className={s.illustrationCredit}>
      <a href={credit.sourceUrl}>{attribution.illustrationAuthor}</a>
      {" · "}<a href="https://creativecommons.org/licenses/by/4.0/">{attribution.illustrationLicense}</a>
      {" · "}{attribution.illustrationChanges}
    </figcaption>}
  </figure>;
}

function EntryDialog({ id, cached, loadEntry, loadHistory, close, closing, language }: {
  language: string;
  closing: boolean;
  id: string;
  cached?: WordEntry;
  loadEntry: WordMapProps["loadEntry"];
  loadHistory: WordMapProps["loadHistory"];
  close: () => void;
}) {
  const copy = useWordMapCopy();
  const titleId = useId();
  const { common } = copy.catalog;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<WordEntry | null>();
  // Topic text is already available. Only request the optional picture for
  // an illustrated entry, and keep showing the text even if that read fails.
  const needsDetail = !cached || cached.hasIllustration;
  useEffect(() => {
    if (!needsDetail || closing) return;
    const request = new AbortController();
    const timeout = window.setTimeout(() => {
      request.abort();
      setResult(null);
    }, 10000);
    setResult(undefined);
    loadEntry(id, request.signal).then(entry => {
      if (!request.signal.aborted) setResult(entry.id === id ? entry : null);
    }).catch(() => { if (!request.signal.aborted) setResult(null); })
      .finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); request.abort(); };
  }, [id, needsDetail, loadEntry, attempt, closing]);
  const entry = cached ?? result;
  const waiting = entry === undefined;
  const title = entry === undefined ? copy.loading : entry === null ? copy.unavailable : entry.word;
  return (
    <DialogSurface backLayer={false} onDismiss={close} data-closing={closing || undefined} data-waiting={waiting || undefined}
      className={`${s.dialog} scrollbar-hide`} aria-labelledby={titleId}>
      <header>
        <div className={s.meaningTitle}>
          <h2 id={titleId} className={waiting ? "sr-only" : undefined} lang={entry ? language : copy.locale} aria-live="polite">{title}</h2>
          {entry && <MeaningStar entry={entry} />}
        </div>
        <button type="button" aria-label={common.close} onClick={close}>
          {waiting ? <WaitingStars /> : <X size={19} aria-hidden />}
        </button>
      </header>
      {entry === null && <button className={s.quiet} type="button" onClick={() => setAttempt(n => n + 1)}>{common.retry}</button>}
      {entry && <>
        {entry.definition && <p lang={language}>{entry.definition}</p>}
        {(result?.illustration || (cached?.hasIllustration && result === undefined)) &&
          <Illustration src={result?.illustration} credit={result?.illustrationCredit}
            attribution={copy} />}
        <dl>
          <div><dt>{copy.direct}</dt><dd>{copy.states[entry.direct]}</dd></div>
          <div><dt>{copy.reverse}</dt><dd>{copy.states[entry.reverse]}</dd></div>
        </dl>
        {(entry.direct > 0 || entry.reverse > 0) &&
          <EntryHistory id={entry.id} load={loadHistory} closing={closing} />}
        <MeaningSources {...entry} />
      </>}
    </DialogSurface>
  );
}

function EntryList({ entries, onOpen, language }: { language: string; entries: WordEntry[]; onOpen: (id: string) => void }) {
  const copy = useWordMapCopy();
  const increment = 80;
  const [limit, setLimit] = useState(40);
  const nextRow = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { nextRow.current?.focus(); }, [limit]);
  return <>
    {entries.slice(0, limit).map((entry, index) => (
      <button key={entry.id} ref={index === limit - increment ? nextRow : undefined} type="button" className={`${s.row} ${s.word}`} onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        onOpen(entry.id);
      }}>
        <span lang={language}>
          <b>{entry.word}</b>
          {entry.definition && <span>{entry.definition}</span>}
        </span>
        {isKnownMeaning(entry) ? <small className={s.known}><Check size={14} aria-hidden />{copy.known}</small>
          : (entry.direct || entry.reverse) ? <small>{copy.learning}</small> : <ChevronRight size={15} aria-hidden />}
      </button>
    ))}
    {entries.length > limit && <button className={s.quiet} type="button" onClick={() => setLimit(n => n + increment)}>{copy.more}</button>}
  </>;
}

function TopicOutline({ slug }: { slug?: string }) {
  return <span className={s.outline}><CollectionOutline slug={slug} /></span>;
}

function TopicThumbnail({ src }: { src?: string }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src || src === failedSrc) return null;
  return <Image className={s.thumb} src={src}
    width={576} height={576} fetchPriority="low" unoptimized alt="" onError={() => setFailedSrc(src)} />;
}

function KnownCount({ copy, known, total }: { copy: Copy; known: number; total: number }) {
  return <>
    <span className={s.count}><span className="sr-only">{copy.known} </span><b>{known}</b> {copy.of} {total}</span>
    {known > 0 && <Track count={known} total={total} />}
  </>;
}

function TopicRow({ copy, topic, onOpen, showKind }: { copy: Copy;
  topic: WordTopic; onOpen: () => void; showKind: boolean;
}) {
  return (
    <button type="button" className={s.row} data-topic={topic.id} onClick={onOpen}>
      {!topic.personal && <TopicOutline slug={topic.slug} />}
      <span className={s.topic}>
        <span>{topic.title}</span>
        {topic.personal && showKind && <small>{copy.personal}</small>}
      </span>
      <KnownCount copy={copy} known={topic.known} total={topic.total} />
      <ChevronRight size={15} aria-hidden />
    </button>
  );
}

function LevelGroup({ copy, level, expanded, onToggle, children }: { copy: Copy;
  level: WordLevel; expanded: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  const id = useId();
  return <div className={s.levelGroup}>
    <button className={s.row} type="button" data-level={level.key} aria-expanded={expanded}
      aria-controls={id} onClick={onToggle}>
      <ChevronRight size={16} aria-hidden />
      <span className={s.topic}>{level.key === "KNM" ? copy.goals.knm : level.label}</span>
      <KnownCount copy={copy} known={level.known} total={level.total} />
    </button>
    <div id={id} className={s.levelTopics} aria-hidden={!expanded}
      ref={node => { node?.toggleAttribute("inert", !expanded); }}>
      <div>{children}</div>
    </div>
  </div>;
}

function TopicAction({ launching, launchError, onLaunch, onFindWords, notice, disabled, page: { topic, topics } }: WordMapProps) {
  const copy = useWordMapCopy();
  if (!topic) return null;
  const catalog = copy.catalog;
  const offerSearch = topic.personal && topics.length === 1 && onFindWords;
  const setup = catalog.features.trainingSetup;
  const label = launching ? setup.starting : topic.known === topic.total ? catalog.common.retry : topic.personal ? copy.launchPersonal : copy.launch;
  return (
    <div className={s.actions}>
      {!notice && launchError && <p role="alert">{launchError}</p>}
      {notice ? <>
        <p role="status">{notice}</p>
        {offerSearch && <button type="button" className={s.quiet} onClick={onFindWords}>{copy.findWords}</button>}
      </> : <button type="button" className={s.launch} aria-busy={launching} disabled={disabled} onClick={onLaunch}>
        <Play size={16} fill="currentColor" aria-hidden />{label}
      </button>}
    </div>
  );
}

export function WordMap(props: WordMapProps) {
  const copy = useWordMapCopy();
  const { tabs, page, savedGoalKey, onGoal, onTopic, onEntry, selectedEntry, loadEntry } = props;
  const { goal, goals, topic, topics, points, entries = [], levels = [] } = page;
  const { known: count, total } = topic ?? goal;
  const personal = goal.key === "personal";
  const canGroup = levels.filter(level => level.key !== "KNM" && level.key !== "personal").length > 1;
  const [byLevel, setByLevel] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const grouped = canGroup && byLevel;
  const learning = points.filter(p => !isKnownMeaning(p) && (p.direct || p.reverse)).length;
  const complete = !topic ? copy.complete : topic.personal ? copy.collectionComplete : copy.topicComplete;
  const bodyRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef({ topic: topic?.id, goal: goal.key });
  const position = useRef({ body: 0, rows: 0 });
  const [localEntry, setLocalEntry] = useState<string | null>(null);
  const id = onEntry ? selectedEntry : localEntry;
  const select = onEntry ?? setLocalEntry;
  const scoreRef = useRef<HTMLDivElement>(null);
  // Browser Back and the close button share the same short exit. Never retain
  // a dialog across a scope change or start another read while it is closing.
  const [leaving, setLeaving] = useState<{ id: string; scope: string }>();
  const scope = topic?.id ?? goal.key;
  useLayoutEffect(() => {
    if (id) {
      setLeaving({ id, scope });
      return;
    }
    if (!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) {
      setLeaving(undefined);
      return;
    }
    const timer = window.setTimeout(() => setLeaving(undefined), 120);
    return () => window.clearTimeout(timer);
  }, [id, scope]);
  const shown = id ?? (!props.loading && leaving?.scope === scope ? leaving.id : undefined);
  const visibleEntry = shown && points.some(p => p.id === shown) ? shown : undefined;
  const lastEntry = useRef(shown);
  useEffect(() => {
    if (lastEntry.current && !shown && document.activeElement === document.body) {
      // Canvas clicks and direct links have no focusable opener.
      (heading.current ?? scoreRef.current)?.focus({ preventScroll: true });
    }
    lastEntry.current = shown;
  }, [shown]);

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { topic: topic?.id, goal: goal.key };
    if (last.topic === topic?.id && last.goal === goal.key) return;
    setLocalEntry(null);
    const body = bodyRef.current!;
    const rows = rowsRef.current!;
    const restoring = !topic && last.topic && last.goal === goal.key;
    body.scrollTop = restoring ? position.current.body : 0;
    rows.scrollTop = restoring ? position.current.rows : 0;
    if (restoring) {
      const row = Array.from(rows.querySelectorAll<HTMLButtonElement>("[data-topic]")).find(el => el.dataset.topic === last.topic);
      row?.focus({ preventScroll: true });
      // A direct link or a changed viewport may not have a saved position.
      row?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    } else if (topic) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [topic, goal.key]);

  function rememberPosition() {
    if (!topic && bodyRef.current && rowsRef.current) {
      position.current = { body: bodyRef.current.scrollTop, rows: rowsRef.current.scrollTop };
    }
  }
  function renderTopic(item: WordTopic) {
    return <TopicRow copy={copy} key={item.id} topic={item} showKind={!personal && !grouped}
      onOpen={() => { rememberPosition(); onTopic(item.id); }} />;
  }
  function changeGrouping(value: boolean) {
    if (value === grouped) return;
    if (rowsRef.current) rowsRef.current.scrollTop = 0;
    setByLevel(value);
  }
  return (
    <div className={s.map} lang={copy.locale}>
      <header className={s.top} key={topic?.id ?? "overview"}>
        {topic ? <>
          <button type="button" className={s.quiet} onClick={() => onTopic(null)}><ChevronLeft size={17} aria-hidden />{copy.title}</button>
          <span>{goal.label}</span>
        </> : <>{tabs}<GoalPicker {...{ goal, goals, savedGoalKey, onGoal }} /></>}
      </header>
      {props.loading && <span className={s.waitingMap} role="status">
        <span className="sr-only">{copy.loadingMap}</span><WaitingStars />
      </span>}
      <div className={`${s.body} scrollbar-hide`} ref={bodyRef} onScroll={rememberPosition} aria-busy={props.loading}>
        <div className={s.grid} key={topic?.id ?? goal.key} data-detail={!!topic}
          ref={node => { if (node) node.inert = !!props.loading; }}>
          <section className={s.chart}>
            {topic && <h1 tabIndex={-1} ref={heading}>
              {!topic.personal && <TopicThumbnail src={topic.thumbnail} />}{topic.title}
            </h1>}
            {topic ? <>
              <div className={s.topicScore} ref={scoreRef} tabIndex={-1}>
                <div role="status" aria-atomic="true">
                  {topic.personal ? <>
                    <strong>{copy.known} {copy.count(count, total)}</strong>
                    <span>{copy.catalog.features.collectionWords.remaining} {total - count}</span>
                  </> : <>
                    <span>{copy.gamePractice.wordsKnown}</span>{" "}
                    <strong>{copy.count(count, total)}</strong>
                  </>}
                </div>
                {topic.personal && <Track count={count} total={total} />}
                <p>{copy.gamePractice.knownRule}</p>
                {total > 0 && count === total && <p>{complete}</p>}
                <TopicAction {...props} />
              </div>
              {props.onOpenTopicLibrary && <button type="button" className={s.topicLibrary} onClick={props.onOpenTopicLibrary}>
                <LibraryBig size={18} aria-hidden />
                <span>{topic.personal ? copy.catalog.features.collectionWords.open : copy.catalog.features.editorialCatalog.open}</span>
                <small>{formatPluralMessage(copy.locale, total, copy.catalog.features.trainingCollections.meanings)}</small>
                <ChevronRight size={16} aria-hidden />
              </button>}
              {props.topicGames}
              <button type="button" className={s.topicBack} onClick={() => onTopic(null)}>
                {personal ? copy.backPersonal : props.notice ? copy.back : copy.gamePractice.back}
              </button>
            </> : <div className={s.summary}>
              <div className={s.score} ref={scoreRef} tabIndex={-1} role="status" aria-atomic="true">
                <span>
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                    <path fill="currentColor" d="M8 0 Q9 7 16 8 Q9 9 8 16 Q7 9 0 8 Q7 7 8 0" />
                  </svg>
                  {copy.known} <strong>{count}</strong> {copy.of} {total}
                </span>
                <span>
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                    <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="2" fill="none" />
                  </svg>
                  {copy.learning} <strong>{learning}</strong>
                </span>
              </div>
              <SettingsHelp label={copy.about} text={[copy.directions, copy.started, copy.overlaps, ...(personal ? [] : [copy.levels])]} />
            </div>}
            {!topic && total > 0 && count === total && <p>{complete}</p>}
            <Sky points={points} topic={topic?.id} contour={page.contour} onOpen={select} />
          </section>
          <section className={s.side}>
            {topic ? <h2 className="sr-only">{copy.catalog.senseCard.sections.meanings}</h2> :
              <header className={s.listHeader}>
                {canGroup ? <SegmentedControl standard label={copy.grouping}>
                  <button type="button" aria-pressed={!grouped} onClick={() => changeGrouping(false)}>{copy.topics}</button>
                  <button type="button" aria-pressed={grouped} onClick={() => changeGrouping(true)}>{copy.byLevel}</button>
                </SegmentedControl>
                  : <h2>{personal ? copy.goals.personal : copy.topics}</h2>}
                <span>{copy.already}</span>
              </header>}
            <div key={grouped ? "levels" : "topics"} className={`${s.rows} scrollbar-hide`} ref={rowsRef} onScroll={rememberPosition}>
              {topic ? <EntryList language={props.language} entries={entries} onOpen={select} /> :
                grouped ? levels.map(level => <LevelGroup copy={copy} key={level.key} level={level}
                  expanded={expanded.includes(level.key)}
                  onToggle={() => setExpanded(current => current.includes(level.key)
                    ? current.filter(key => key !== level.key) : [...current, level.key])}>
                  {topics.filter(item => level.topicIds.includes(item.id)).map(renderTopic)}
                </LevelGroup>) : topics.map(renderTopic)}
            </div>
          </section>
        </div>
      </div>
      {visibleEntry &&
        <EntryDialog language={props.language} key={visibleEntry} id={visibleEntry} closing={!id} loadEntry={loadEntry} loadHistory={props.loadHistory}
          cached={entries.find(e => e.id === visibleEntry)} close={() => { if (id) select(null); }} />}
    </div>
  );
}
