import React from "react";
import { ArrowRight, BookOpen, ChevronRight, Clock } from "lucide-react";
import { ProgressThread } from "@/components/practice/ui/ProgressThread";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import launch from "@/components/practice/ui/launchAction.module.css";
import { formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import type strings from "./en.json";
import type { Language, Pack } from "./model";
import s from "./games.module.css";

type Props = {
  story: Pack;
  example?: string;
  storyCount: number;
  progress: { seen: number; total: number };
  initialSeen?: number;
  language: Language;
  text: typeof strings;
  onOpen: () => void;
  onBrowse: () => void;
};

// Game progress stores answers, not durations. Allow about 20 seconds per question.
const questionsPerMinute = 3;

export function FeaturedStory({ story, example, storyCount, progress, initialSeen, language, text: t, onOpen, onBrowse }: Props) {
  const { preferences } = useTrainingInteractions();
  const { seen, total } = progress;
  const remaining = total - seen;
  const minutes = Math.ceil(remaining / questionsPerMinute);
  return (
    <section className={s.storyCard} aria-labelledby="games-featured-story">
      <div className={s.storyTop}>
        <span><BookOpen size={16} aria-hidden="true" />{t.storyBadge}</span>
        <button type="button" className={s.textButton} onClick={onBrowse}>
          {t.allStories} · {storyCount}<ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
      <div>
        <h2 id="games-featured-story">{story.title}</h2>
        {example && <p className={s.storyExample} lang="nl">{example}</p>}
      </div>
      <div className={s.storyActions}>
        <div className={s.storyStatus}>
          <span>{remaining ? formatPluralMessage(language, remaining, t.storyRemaining) : t.storyComplete}</span>
          {remaining > 0 && (
            <span className={s.duration}>
              <Clock size={16} aria-hidden="true" />
              {formatMessage(t.storyMinutes, { minutes })}
            </span>
          )}
        </div>
        <ProgressThread completed={seen} total={total} label={t.seen} maxDots={30} initialCompleted={initialSeen}
          animated={preferences.animation && preferences.progressAnimation !== "off"} />
        <button type="button" className={launch.primary} onClick={onOpen} data-pack={story.id}>
          {seen === 0 ? t.start : remaining ? t.resume : t.again}<ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
