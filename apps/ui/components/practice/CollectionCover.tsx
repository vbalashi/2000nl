"use client";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getInterfaceCatalog, formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import React, { useState } from "react";
import Image from "next/image";
import overview from "./trainingOverview.module.css";
import styles from "./collectionCover.module.css";

type Props = {
  language: OnboardingLanguage;
  name: string;
  level: string;
  languageName: string;
  materialLanguage?: string;
  count: number;
  artUrl?: string;
  personal?: string;
  started?: number;
  children?: React.ReactNode;
};

export function CollectionCover({ language, name, level, languageName, materialLanguage, count, artUrl, personal, started, children }: Props) {
  const {cover:copy, meanings} = getInterfaceCatalog(language).features.trainingCollections;
  const [failed, setFailed] = useState<string>();
  const hideFailedCover = React.useCallback(() => setFailed(artUrl), [artUrl]);
  return (
    <div className={styles.cover}>
      <div className={overview.heroTop}>
        <span className={overview.eyebrow}>{formatMessage(copy.languageLevel, {level,language:languageName})}</span>
        {children}
      </div>
      <div className={styles.intro}>
        <div>
          <h2 lang={personal ? undefined : materialLanguage}>{name}</h2>
          {personal && <p className={overview.personalSource}>{personal}</p>}
          {started ? <div className={styles.coverage}>
            <p className={overview.description}>{copy.started}</p>
            <strong>{formatMessage(copy.progress, {started, total: count})}</strong>
            <div className={overview.progress} role="progressbar" aria-label={copy.started}
              aria-valuenow={started} aria-valuemax={count} aria-valuemin={0}>
              <span style={{width: (100 * started / count) + "%"}} />
            </div>
          </div> : <p className={overview.description}>{formatMessage(copy.contents, {meanings: formatPluralMessage(language, count, meanings)})}</p>}
        </div>
        {artUrl && failed !== artUrl && <Image src={artUrl} alt="" width={576} height={500} unoptimized
          className={styles.illustration} onError={hideFailedCover} />}
      </div>
    </div>
  );
}

export function collectionProgress(language: OnboardingLanguage, completed: number, total: number | null) {
  const copy = getInterfaceCatalog(language).features.trainingCollections.cover;
  if (!completed) return copy.firstCard;
  const progress = formatPluralMessage(language, completed, copy.completed);
  return total === null ? progress + "." : formatMessage(copy.remaining, {
    progress, total, left: Math.max(0, total - completed),
  });
}

export function collectionActivity(language: OnboardingLanguage, due: number | null, remaining: number | null, size: number | string, pace?: number) {
  const copy = getInterfaceCatalog(language).features.trainingCollections.cover;
  if (due === null || remaining === null) return null;
  const count = typeof size === "number" ? Math.min(size, due + remaining) : due;
  if (!count) return null;
  const cards = formatPluralMessage(language, count, copy.cards);
  const label = due && !remaining ? copy.reviews : copy.nextSession;
  return [label, cards, estimatedTime(language, count, pace)].filter(Boolean).join(" · ");
}

export function estimatedTime(language: OnboardingLanguage, count: number, pace?: number) {
  const copy = getInterfaceCatalog(language).features.trainingCollections.cover;
  const minutes = pace ? count * pace / 60000 : 0;
  return minutes ? minutes < 1 ? copy.shortTime : formatMessage(copy.time, {minutes: Math.round(minutes)}) : "";
}
