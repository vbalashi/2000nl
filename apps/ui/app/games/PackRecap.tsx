import React from "react";
import { BookOpen, ChevronDown, ChevronRight, Folder, ListChecks } from "lucide-react";
import { ProgressThread } from "@/components/practice/ui/ProgressThread";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import launch from "@/components/practice/ui/launchAction.module.css";
import type strings from "./en.json";
import { gamesCopy } from "./homeCopy";
import type { Language, Round } from "./model";
import s from "./session.module.css";

export type PackSummary = {
  completed: number;
  total: number;
  onHome: () => void;
  onFinish: () => void;
};

export function PackRecap({ summary, language, text: t, round, correct, onClose, onContinue, children }: {
  summary: PackSummary;
  language: Language;
  text: typeof strings;
  round: Round;
  correct: number;
  onClose: () => void;
  onContinue?: () => void;
  children: React.ReactNode;
}) {
  const { preferences } = useTrainingInteractions();
  const { completed, total } = summary;
  const left = total - completed;
  const story = round.storyTotal !== undefined;
  const next = round.nextStory;
  const copy = gamesCopy(language);
  const title = story && !left ? t.storyComplete : t.roundDone;
  const remaining = t.storyRemaining[new Intl.PluralRules(language).select(left)].replace("{count}", String(left));
  const size = round.questions.length;
  const Icon = story ? BookOpen : Folder;

  return (
    <section className={s.recap}>
      <h1>{title}</h1>
      <p>{round.title}</p>
      <div className={s.packScore}>
        <h2>{left ? remaining : copy.questions(total)}</h2>
        <p>{correct} / {size} {t.independent}</p>
        <ProgressThread completed={completed} total={total} label={t.seen}
          animated={preferences.animation && preferences.progressAnimation !== "off"} />
      </div>
      <details>
        <summary tabIndex={0}><ListChecks size={19} aria-hidden />{copy.answers}
          <ChevronDown size={16} aria-hidden /></summary>
        {children}
      </details>
      {next && onContinue && <>
        <h3>{t.continue}</h3>
        <button tabIndex={0} type="button" className={s.packLink} onClick={onContinue}>
          <BookOpen size={19} aria-hidden /><span>{next.title}<small>{copy.questions(next.items.length)}</small></span>
          <ChevronRight size={16} aria-hidden />
        </button>
      </>}
      <button tabIndex={0} type="button" className={s.packLink} onClick={onClose}>
        <Icon size={19} aria-hidden />{story ? t.allStories : t.gameMaterial}<ChevronRight size={16} aria-hidden />
      </button>
      <div className={s.packActions}>
        <button tabIndex={0} type="button" className={s.link} onClick={summary.onHome}>{t.toGames}</button>
        {onContinue && <button tabIndex={0} type="button" className={launch.primary} onClick={onContinue}>
          {next ? copy.nextStory : t.nextRound}
        </button>}
      </div>
    </section>
  );
}
