"use client";
import { useWordMapCopy } from "@/components/words/copy";

import React, { useLayoutEffect, useRef } from "react";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { DetailedStats } from "@/lib/types";
import type { MaterialProgress } from "@/lib/training/activity/material";
import { AccountStatistics } from "./statistics/AccountStatistics";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { ProgressMap, type MapControl } from "@/components/words/ProgressMap";
import styles from "@/components/words/progress.module.css";

type Props = {
  userId?: string;
  languageCode?: string;
  open: boolean;
  interfaceLanguage: OnboardingLanguage;
  stats: DetailedStats;
  onStartTraining: () => void;
  onPractiseMaterial?: (languageCode: string, material: MaterialProgress) => void;
  onHistory?: () => void;
  map?: MapControl;
};

export function StatisticsDestination(props: Props) {
  const { userId, languageCode, open, interfaceLanguage, onStartTraining, onPractiseMaterial, onHistory, map } = props;
  const wordsCopy = useWordMapCopy(interfaceLanguage);

  const words = map?.location.view === "words";
  const retainedWords = useRef<{ owner: string; language: string; location: MapControl["location"] }>();
  useLayoutEffect(() => {
    if (words) retainedWords.current = undefined;
  }, [words]);

  if (!userId || !languageCode) return null;
  const statistics = getUiMessages(interfaceLanguage).navigation.statistics;
  const retained = retainedWords.current;
  const wordsMap = words ? map : map && retained?.owner === userId && retained.language === languageCode
    ? { ...map, location: retained.location } : undefined;
  const tabs = map && <SegmentedControl standard label={wordsCopy.progress}>
    <button type="button" aria-pressed={words} onClick={() => !words && map.navigate({view:"words"})}>{wordsCopy.title}</button>
    <button type="button" aria-pressed={!words} onClick={() => {
      if (!words) return;
      // Preserve an explicit goal selection during this tab switch. Browser Back can still cancel it.
      retainedWords.current = { owner: userId, language: languageCode, location: map.location };
      map.navigate({view:"statistics"});
    }}>{statistics}</button>
  </SegmentedControl>;
  return (
    <section aria-hidden={!open} aria-label={map ? wordsCopy.progress : statistics} className={`${open ? "flex" : "hidden"} h-full min-h-0 flex-col overflow-hidden`}>
      {wordsMap && <ProgressMap owner={userId} language={languageCode} control={wordsMap} tabs={tabs} open={open && words} />}
      {!words && tabs && <div className={styles.tabs}>{tabs}</div>}
      <div hidden={words} className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">
        <AccountStatistics userId={userId} languageCode={languageCode} open={open && !words} interfaceLanguage={interfaceLanguage}
          onPractiseMaterial={onPractiseMaterial ?? (() => onStartTraining())} onHistory={onHistory} />
      </div>
    </section>
  );
}
