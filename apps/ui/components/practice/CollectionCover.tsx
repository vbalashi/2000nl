"use client";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useState } from "react";
import { contextProgress } from "@/lib/training/availability/contextProgress";
import Image from "next/image";
import { ChevronRight, Clock } from "lucide-react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getInterfaceCatalog, formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import type { TrainingOverviewAvailability, TrainingOverviewItem } from "./TrainingOverview";
import { ProgressThread } from "./ui/ProgressThread";
import { useTrainingInteractions } from "./ui/TrainingInteractionPreferences";
import styles from "./collectionCover.module.css";

type Props = {
  language: OnboardingLanguage;
  item: TrainingOverviewItem;
  availability?: TrainingOverviewAvailability;
  empty: boolean;
  resume?: {completed: number; total: number | null; pace?: number};
  onBrowse?: () => void;
  onRetry?: () => void;
  children: React.ReactNode;
};

export function monogram(name: string, language: OnboardingLanguage) {
  const words = name.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const first = Array.from(words[0] ?? "");
  if (!first.length) return Array.from(name)[0];
  return first[0].toLocaleUpperCase(language) + (words.length > 1
    ? Array.from(words[1])[0].toLocaleUpperCase(language)
    : (first[1] ?? "").toLocaleLowerCase(language));
}

export function collectionProgress(language: OnboardingLanguage, completed: number, total: number | null) {
  const copy = getInterfaceCatalog(language).features.trainingCollections.cover;
  if (!completed) return copy.firstCard;
  const progress = formatPluralMessage(language, completed, copy.completed);
  return total === null ? progress + "." : formatMessage(copy.remaining, {
    progress, total, left: Math.max(0, total - completed),
  });
}

function activityCount(item: TrainingOverviewItem, availability?: TrainingOverviewAvailability) {
  if (availability?.status !== "ready") return null;
  const due = item.cardFilter === "new" ? 0 : availability.dueToday;
  const fresh = item.cardFilter === "review" ? 0 : availability.stillNew;
  if (due === null || fresh === null) return null;
  return typeof item.sessionSize === "number" ? Math.min(item.sessionSize, due + fresh) : due;
}

function estimatedTime(language: OnboardingLanguage, count: number, pace?: number) {
  if (!pace) return "";
  const copy = getInterfaceCatalog(language).ui.statistics;
  const minutes = count * pace / 60000;
  return minutes < 1 ? copy.lessThanMinute : "~" + formatMessage(copy.minutes, {count: Math.round(minutes)});
}

// A card count cannot stand in for source progress when opposite directions or
// multiple exercises can refer to the same meaning.
function sourceProgress(item: TrainingOverviewItem, availability?: TrainingOverviewAvailability) {
  if (item.coverage?.status === "ready") return item.coverage;
  if (item.wholeCollection !== undefined || item.coverage?.status === "loading" || item.coverage?.status === "error") return {};
  if (availability?.status === "ready" && availability.totalMeanings !== undefined) {
    const {totalMeanings:total, totalCards, totalReviews, stillNew} = availability;
    if (item.family === "word-in-context") return contextProgress(total, totalCards, stillNew) ?? {total};
    const onePerMeaning = total === totalCards && totalReviews !== null && stillNew !== null &&
      totalReviews + stillNew === total;
    return {total, started: onePerMeaning ? totalReviews : undefined};
  }
  // An unfiltered preview cannot describe a narrowed personal selection.
  return item.coverage ? {} : {total: item.collection?.count, started: item.collection?.started};
}

function CoverArt({src, initials, personal}: {src?: string; initials: string; personal: boolean}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  return <div className={styles.art} aria-hidden="true">
    {status !== "ready" && <span>{initials}</span>}
    {src && status !== "error" &&
      <Image src={src} alt="" width={personal ? 88 : 576} height={personal ? 88 : 500} unoptimized
        style={status === "loading" ? {visibility: "hidden"} : undefined}
        onLoad={() => setStatus("ready")} onError={() => setStatus("error")} />}
  </div>;
}

export function CollectionCover({ language, item, availability, empty, resume, onBrowse, onRetry, children }: Props) {
  const {features, ui} = getInterfaceCatalog(language);
  const {cover, meanings} = features.trainingCollections;
  const {preferences} = useTrainingInteractions();
  const personal = item.collection || item.editorial ? undefined : item.personalCover;
  const artUrl = item.collection?.artUrl ?? personal?.src;
  const {started, total} = sourceProgress(item, availability);
  const known = item.coverage?.status === "ready" && "known" in item.coverage ? item.coverage.known : undefined;
  const progress = known !== undefined && total !== undefined
    ? formatMessage(item.wholeCollection || total === 1 ? features.trainingSource.wholeCollection : features.trainingSource.known,
        {known:known.toLocaleString(language), total:total.toLocaleString(language)})
    : !total ? undefined : started === undefined
    ? formatPluralMessage(language, total, meanings)
    : formatMessage(cover.startedProgress, {started, total});
  const cards = item.dailyLimitReached ? null : resume ? resume.total === null ? null : resume.total - resume.completed
    : empty ? null : activityCount(item, availability);
  const time = cards ? estimatedTime(language, cards, resume?.pace ?? item.pace ?? item.collection?.pace) : "";
  const calculating = !item.dailyLimitReached && !resume && !empty && availability?.status === "loading";
  const progressPending = item.coverage?.status === "loading";
  const browseText = progress ?? (item.wholeCollection !== undefined || item.collection ? features.trainingSource.viewCollection
    : item.onBrowseSource ? features.collectionWords.open : undefined);

  return <>
    <div className={styles.cover}>
      <div className={styles.details}>
        <h2 title={item.name} lang={item.name === item.materialTitle ? item.languageCode : undefined}>{item.name}</h2>
        <div className={styles.progress} aria-live="polite" aria-busy={progressPending}>
          {!item.collection && !item.editorial && item.languageCode && item.language !== item.name &&
            !progress && !progressPending && <span>{item.language}{(onBrowse && browseText || item.coverage?.status === "error") && " · "}</span>}
          {onBrowse && browseText
            ? <button type="button" onClick={onBrowse}>{browseText}<ChevronRight size={14} aria-hidden /></button>
            : progressPending && !calculating ? <ReadPlaceholder label={features.trainingSetup.calculating} inline/> : progress}
          {item.coverage?.status === "error" &&
            <button type="button" onClick={item.coverage.retry} title={features.wordProgress.map.refreshFailed}
              aria-label={features.wordProgress.map.refreshFailed + " " + ui.trainingOverview.retry}>{ui.trainingOverview.retry}</button>}
        </div>
        {resume && cards && !item.dailyLimitReached ? <div className={styles.session}>{ui.builder.session}</div> : null}
        <div className={styles.activity} aria-live="polite" aria-busy={calculating}>
          {item.dailyLimitReached ? null : calculating ? <ReadPlaceholder label={features.trainingSetup.calculating} inline/>
            : !resume && availability?.status === "error"
              ? <>{availability.message ?? ui.trainingOverview.availabilityFailed} {onRetry &&
                  <button type="button" onClick={onRetry}>{ui.trainingOverview.retry}</button>}</>
              : cards ? <>
                  <span>{formatPluralMessage(language, cards, resume ? cover.cardsLeft : cover.cards)}</span>
                  {time && <span className={styles.duration}><Clock size={15} aria-hidden />{time}</span>}
                </>
              : resume ? collectionProgress(language, resume.completed, null) : null}
        </div>
      </div>
      <CoverArt key={artUrl} src={artUrl} initials={monogram(item.name, language)} personal={Boolean(personal)} />
      {children}
    </div>
    {resume && resume.total !== null &&
      <ProgressThread completed={resume.completed} total={resume.total} label={ui.trainingOverview.sessionProgress}
        animated={preferences.animation && preferences.progressAnimation !== "off"} />}
  </>;
}
