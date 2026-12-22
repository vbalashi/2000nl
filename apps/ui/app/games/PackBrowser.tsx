"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronLeft, ChevronDown, ChevronRight } from "lucide-react";
import { OverviewScroll } from "@/components/practice/ui/OverviewScroll";
import { ProgressThread } from "@/components/practice/ui/ProgressThread";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { PracticePanel } from "@/components/practice/ui/PracticePanel";
import launch from "@/components/practice/ui/launchAction.module.css";
import { formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import { gameIcon } from "./gameIcons";
import type { Catalog, Language, Pack } from "./model";
import { nextRound, packProgress, type Progress } from "./progress";
import { estimatedGameMinutes, gamesCopy } from "./homeCopy";
import en from "./en.json";
import ru from "./ru.json";
import browserEn from "./packBrowser.en.json";
import browserRu from "./packBrowser.ru.json";
import s from "./PackBrowser.module.css";

type Props = {
  content: Catalog;
  progress: Progress;
  language: Language;
  size: number;
  stories: boolean;
  group: string;
  onGroup: (group: string) => void;
  onOpen: (pack: Pack) => void;
  onBack: () => void;
  initialTop?: number;
  onScroll?: (top: number) => void;
};

export function PackBrowser({ content, progress, language, size, stories, group, onGroup, onOpen, onBack, initialTop = 0, onScroll }: Props) {
  const copy = language === "ru" ? browserRu : browserEn;
  const games = language === "ru" ? ru : en;
  const title = stories ? copy.stories : copy.title;
  const { preferences } = useTrainingInteractions();
  const [more, setMore] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const groups = [...new Set(["plural", "articles", ...Object.keys(content.packs)])]
    .filter(id => id !== "stories" && content.packs[id]?.some(pack => pack.items.length));
  const active = stories ? "stories" : groups.includes(group) ? group : groups[0];
  const initialScroll = useRef({group: active, top: initialTop});
  const label = (id: string) => games.groups[id as keyof typeof games.groups] ?? id;
  const shortcut = (id: string) => id === "plural" || id === "articles" ? copy[id] : label(id);
  const extraSelected = groups.indexOf(active) >= 2;
  const Icon = stories ? BookOpen : gameIcon(active);
  const packs = (content.packs[active] ?? []).filter(pack => pack.items.length).map(pack => ({
    pack, ...packProgress(progress, pack.items),
  }));
  const partial = ({ seen, total }: typeof packs[number]) => seen > 0 && seen < total;
  const featured = (stories && packs.find(row => row.pack.id === group && partial(row))) ||
    packs.find(partial) || packs.find(row => !row.seen) || packs[0];
  const others = packs.filter(row => row !== featured);

  useLayoutEffect(() => {
    if (active !== initialScroll.current.group) initialScroll.current = {group: active, top: 0};
    if (scroll.current) scroll.current.scrollTop = initialScroll.current.top;
  }, [active]);

  useLayoutEffect(() => {
    back.current?.focus({ preventScroll: true });
  }, []);

  function count({ seen, total }: typeof packs[number]) {
    if (seen === total) return stories ? games.storyComplete : games.done;
    return formatPluralMessage(language, total - seen, seen || stories ? games.storyRemaining : copy.questions);
  }

  function sample(pack: Pack) {
    const next = pack.items.find(id => !Object.hasOwn(progress.seen, id)) ?? pack.items[0];
    return content.items[next]?.prompt.replace("___", "…");
  }

  function card(row: typeof packs[number]) {
    const { pack, seen, total } = row;
    const complete = seen === total;
    // Story replays always start at the beginning. Ordinary replays may have
    // a short final slice, so use the same ordering as the launch action.
    const length = stories && complete ? Math.min(size, total) : nextRound(progress, pack.items, size).length;
    const action = complete ? games.again : seen ? games.resume : stories ? games.start : copy.start;
    const example = stories && sample(pack);
    return <section className={s.card} aria-labelledby="featured-pack">
      {stories && <p className={s.kicker}>{partial(row) ? copy.continueStory : games.storyBadge}</p>}
      <h2 id="featured-pack">{pack.title}</h2>
      {example ? <p className={s.example} lang="nl">{example}</p>
        : pack.description && <p className={s.description}>{pack.description}</p>}
      <p className={s.count}>
        {count(row)}
        {(!stories || length < total - seen) && <> · {formatMessage(copy.round, {count:length})}</>}
        {stories && !complete && <> · {formatMessage(games.storyMinutes, {minutes:Math.ceil(estimatedGameMinutes(total - seen))})}</>}
      </p>
      {stories && <ProgressThread completed={seen} total={total} label={games.seen}
        animated={preferences.animation && preferences.progressAnimation !== "off"} />}
      <button type="button" className={launch.primary} data-pack={pack.id} onClick={() => onOpen(pack)}>{action}</button>
    </section>;
  }

  return <div className={s.browser} lang={language}
    onScrollCapture={event => {
      if (event.target === scroll.current) onScroll?.(scroll.current.scrollTop);
    }}
    onKeyDown={event => {
      if (event.key !== "Escape" || more || event.defaultPrevented) return;
      event.stopPropagation();
      onBack();
    }}>
    <button className={s.back} ref={back} type="button" onClick={onBack} aria-label={games.toGames}>
      <ChevronLeft size={17} aria-hidden className="rtl:-scale-x-100" />{gamesCopy(language).title}
    </button>
    <OverviewScroll label={title} scrollRef={scroll} hero={<header className={s.heading}>
      <h1>{title}</h1>
      <p>{stories ? copy.storySubtitle : copy.subtitle}</p>
      {!stories && groups.length > 1 && <div className={s.tabs} role="group" aria-label={games.gameKinds}>
        {groups.slice(0, 2).map(id => <button key={id} type="button" aria-pressed={active === id}
          onClick={() => onGroup(id)}>{shortcut(id)}</button>)}
        {groups.length > 2 && <button type="button" aria-haspopup="dialog" aria-expanded={more}
          data-selected={extraSelected || undefined} onClick={() => setMore(true)}>
          {extraSelected ? <>{label(active)} <ChevronDown size={16} aria-hidden /></> : copy.more}
        </button>}
      </div>}
    </header>} tools={featured && card(featured)}>
      {!featured ? <p role="status">{stories ? copy.emptyStories : copy.empty}</p> :
        !!others.length && <div className={s.list}>
          {stories && <h2>{copy.moreStories}</h2>}
          {others.map(row => {
            const { pack } = row;
            const example = stories && !row.seen && sample(pack);
            return <button type="button" key={pack.id} className={s.row} data-pack={pack.id} onClick={() => onOpen(pack)}>
              <Icon size={20} aria-hidden />
              <span><strong>{pack.title}</strong>
                {example ? <small lang="nl">{example}</small> : <small>{count(row)}</small>}
              </span>
              <ChevronRight size={16} aria-hidden />
            </button>;
          })}
        </div>}
    </OverviewScroll>
    {more && <PracticePanel language={language} title={games.gameKinds} onClose={() => setMore(false)}>
      <div className={s.options}>
        {groups.map(id => {
          const TypeIcon = gameIcon(id);
          return <button className={s.row} key={id} type="button" aria-pressed={active === id}
            onClick={() => { onGroup(id); setMore(false); }}>
            <TypeIcon size={20} aria-hidden /><span>{label(id)}</span>{active === id && <Check size={18} aria-hidden />}
          </button>;
        })}
      </div>
    </PracticePanel>}
  </div>;
}
