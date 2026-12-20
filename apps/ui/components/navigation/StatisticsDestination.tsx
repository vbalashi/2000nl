"use client";
import { useWordMapCopy } from "@/components/words/copy";

import React from "react";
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

  if (!userId || !languageCode) return null;
  const statistics = getUiMessages(interfaceLanguage).navigation.statistics;
  const words = map?.location.view === "words";
  const tabs = map && <SegmentedControl standard label={wordsCopy.progress}>
    <button type="button" aria-pressed={words} onClick={() => !words && map.navigate({view:"words"})}>{wordsCopy.title}</button>
    <button type="button" aria-pressed={!words} onClick={() => words && map.navigate({view:"statistics"})}>{statistics}</button>
  </SegmentedControl>;
  return (
    <section aria-hidden={!open} aria-label={map ? wordsCopy.progress : statistics} className={`${open ? "flex" : "hidden"} h-full min-h-0 flex-col overflow-hidden`}>
      {words && open && <ProgressMap owner={userId} language={languageCode} control={map} tabs={tabs} />}
      {!words && tabs && <div className={styles.tabs}>{tabs}</div>}
      <div hidden={words} className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">
        <AccountStatistics userId={userId} languageCode={languageCode} open={open && !words} interfaceLanguage={interfaceLanguage}
          onPractiseMaterial={onPractiseMaterial ?? (() => onStartTraining())} onHistory={onHistory} />
      </div>
    </section>
  );
}
