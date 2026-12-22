import React from "react";
import { OverviewScroll } from "@/components/practice/ui/OverviewScroll";
import { BookOpen, Check, ChevronRight, Folder, LibraryBig, RotateCcw } from "lucide-react";
import launch from "@/components/practice/ui/launchAction.module.css";
import type { Catalog, Language, Pack } from "./model";
import type { MaterialOption } from "./materialOptions";
import type { Progress } from "./progress";
import { dayKey, packProgress } from "./progress";
import { gameIcon } from "./gameIcons";
import { toggleGameChoice } from "./pickerPlan";
import { gamesCopy } from "./homeCopy";
import type strings from "./en.json";
import en from "./picker.en.json";
import ru from "./picker.ru.json";
import s from "./GamesHome.module.css";

const order = ["articles", "verbs", "plural", "antonyms", "synonyms", "comparisons"];
function example(id: string, word: string) {
  switch (id) {
    case "articles": return "… " + word;
    case "antonyms": return word + " ↔ …";
    case "synonyms": return word + " ≈ …";
    case "comparisons": return word + " · … · …";
    default: return word + " → …";
  }
}

type Props = {
  language: Language;
  text: typeof strings;
  content: Catalog;
  options: MaterialOption[];
  selected: string[];
  limit: number;
  onSelect: (ids: string[]) => void;
  progress: Progress;
  questions: string[];
  material?: string;
  story?: Pack;
  message?: React.ReactNode;
  onReload?: () => void;
  onStart: () => void;
  onBrowse: (page: "sets" | "stories" | "review" | "sources") => void;
  scrollRef: React.RefObject<HTMLDivElement>;
  expanded: boolean;
  onExpand: (value: boolean) => void;
};

export function GamesHome({ language, text: t, content, options, selected, limit, onSelect, progress,
  questions, material, story, message, onReload, onStart, onBrowse, scrollRef, expanded, onExpand }: Props) {
  const copy = gamesCopy(language);
  const picker = language === "ru" ? ru : en;
  const ids = options.map(option => option.id);
  const sorted = [...order.filter(id => ids.includes(id)), ...ids.filter(id => !order.includes(id))];
  const visible = expanded ? sorted : sorted.filter((id, i) => i < 6 || selected.includes(id));
  const types = (id: string) => id === "articles" ? copy.articles : t.groups[id as keyof typeof t.groups] ?? id;
  const atLimit = selected.length >= limit && sorted.length > limit;
  const difficulty = Object.values(progress.difficult).filter(entry => content.items[entry.id]);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = dayKey(yesterday);
  const prior = difficulty.every(entry => entry.day === yesterdayKey);
  const fresh = questions.filter(id => !Object.hasOwn(progress.seen, id)).length;
  const review = questions.filter(id => Object.hasOwn(progress.seen, id) && progress.difficult[content.items[id].key]).length;
  const familiar = questions.length - fresh - review;
  const details = [fresh && copy.fresh(fresh), review && copy.review(review), familiar && copy.seen(familiar)].filter(Boolean);
  const summary = selected.length === 1 && fresh === questions.length
    ? types(selected[0]) + " · " + copy.questions(questions.length) : details.join(" · ");
  const packs = content.packs;
  const sets = packs[selected[0]] ?? packs.plural ?? Object.entries(packs).find(([id, list]) => id !== "stories" && list.length)?.[1];
  const storyStats = story && packProgress(progress, story.items);
  const left = storyStats ? storyStats.total - storyStats.seen : 0;
  const remaining = t.storyRemaining[new Intl.PluralRules(language).select(left)].replace("{count}", String(left));
  return (
    <div className={s.wrapper}>
      <OverviewScroll label={copy.title} scrollRef={scrollRef} hero={<header className={s.title}>
          <h1>{copy.title}</h1>
          <span>{picker.choose}</span>
      </header>}>
        <section aria-label={t.exercises} className={s.grid}>
          <button type="button" className={s.mix} aria-pressed={!selected.length} onClick={() => onSelect([])}>
            <RotateCcw aria-hidden size={17} />
            <strong>{picker.mix}</strong>
            {selected.length ? <span>{copy.select}</span> : <Check aria-hidden size={16} />}
          </button>
          {visible.map(id => {
            const option = options.find(row => row.id === id)!;
            const Icon = gameIcon(id);
            const checked = selected.includes(id);
            return (
              <button type="button" key={id} className={s.tile} aria-pressed={checked} data-game={id}
                disabled={!checked && atLimit} onClick={() => onSelect(toggleGameChoice(selected, id, ids))}>
                <Icon size={20} aria-hidden />
                <span>
                  <strong>{types(id)}</strong>
                  {material ? <small>{copy.questions(option.count)}</small> :
                    <small lang="nl">{example(id, content.items[option.ids[0]].word)}</small>}
                </span>
                {checked && <Check size={15} aria-hidden />}
              </button>
            );
          })}
        </section>
        {sorted.length > 6 && <button className={s.more} type="button" aria-expanded={expanded}
          onClick={() => onExpand(!expanded)}>{expanded ? copy.collapse : copy.all}</button>}
        {atLimit && <p className={s.note}>{picker.typeLimit.replace("{count}",String(limit))}</p>}
        <div className={s.rows}>
          <button type="button" onClick={() => onBrowse("sources")} data-material="change">
            <LibraryBig size={20} aria-hidden />
            <span><strong>{copy.library}</strong><small>{material ?? copy.allWords}</small></span>
            <span>{copy.change}</span>
          </button>
          {difficulty.length > 0 && <button type="button" onClick={() => onBrowse("review")}>
            <RotateCcw size={17} aria-hidden />
            <span><strong>{t.difficult}</strong><small>{prior ? copy.yesterday(difficulty.length) : copy.review(difficulty.length)}</small></span>
            <span>{t.repair}</span>
          </button>}
          {!!sets?.length && <button type="button" data-section="sets" onClick={() => onBrowse("sets")}>
            <Folder size={19} aria-hidden />
            <span><strong>{t.gameMaterial}</strong><small>{sets.slice(0, 2).map(p => p.title).join(" · ")}</small></span>
            <ChevronRight size={16} aria-hidden />
          </button>}
          {story && <button type="button" data-section="stories" onClick={() => onBrowse("stories")}>
            <BookOpen size={19} aria-hidden />
            <span><strong>{copy.story}</strong><small>{story.title} · {left ? remaining : t.storyComplete}</small></span>
            <ChevronRight size={16} aria-hidden />
          </button>}
        </div>
      </OverviewScroll>
      <footer className={s.footer}>
        <button type="button" className={launch.primary} onClick={onReload ?? onStart}
          disabled={!onReload && !questions.length}>{onReload ? copy.retry : t.start}</button>
        <p role="status" className={s.note}>{message ?? (questions.length ? summary : t.empty)}</p>
      </footer>
    </div>
  );
}
