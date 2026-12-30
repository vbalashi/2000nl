"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import React from "react";
import { interfaceFormattingLocale } from "@/lib/i18n/registry";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import { getUiMessages } from "@/lib/uiMessages";
import { PracticePanel } from "@/components/practice/ui/PracticePanel";
import { RecentActivityList, type ActivityRow } from "@/components/practice/RecentActivityList";
import activityStyle from "@/components/practice/recentActivity.module.css";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import stateStyle from "@/components/practice/library/libraryWorkspace.module.css";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  fetchRecentTrainingHistory,
  type RecentTrainingHistoryItem,
} from "@/lib/training/trainingHistoryService";

const formatTime = (language: OnboardingLanguage, value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(interfaceFormattingLocale(language), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

type Props = {
  languageCode?: string;
  open: boolean;
  userId: string;
  interfaceLanguage: OnboardingLanguage;
  onReturnToTraining: () => void;
  onOpenMeaning?: (item:RecentTrainingHistoryItem)=>void;
};

export function TrainingHistoryDestination({
  open,
  languageCode,
  userId,
  interfaceLanguage,
  onReturnToTraining,
  onOpenMeaning,
}: Props) {
  const text = getUiMessages(interfaceLanguage).trainingHistory;
  const exerciseLabel = (item: RecentTrainingHistoryItem) => item.exercise
    ? text.exercises[item.exercise.family === "translation" ? "translation" : item.exercise.direction === null ? "idiom" : item.exercise.direction === "reverse" ? "idiomReverse" : "idiomDirect"]
    : item.cardTypeId === "both-directions" ? text.modes["word-to-definition"].replace("→", "↔") : text.modes[item.cardTypeId];
  const [requestVersion, setRequestVersion] = React.useState(0);
  const load = React.useCallback((signal: AbortSignal) => fetchRecentTrainingHistory(signal), []);
  const read = useRetainedAccountRead("recent-history", userId, load, open, requestVersion);
  const visibleLoadState = read.status === "ready"
    ? { ...read, ...read.value }
    : { ...read, items: [] as RecentTrainingHistoryItem[], hasMore: false };
  const refreshFailed = read.status === "ready" && read.refreshFailed;
  const tones = { learning_started: "Started", review_fail: "Again", review_hard: "Hard", review_success: "Good", review_easy: "Easy", known: "Known", restored: "Started", excluded: "Excluded" } as const;
  const items: ActivityRow[] = visibleLoadState.items.filter(item => !languageCode || item.contentLanguageCode === languageCode).map((item) => ({
    id: item.activityId,
    word: item.exercise?.text ?? item.headword,
    meaning: item.meaningText,
    meaningPosition: item.meaningPosition,
    at: item.reviewedAt,
    exercise: exerciseLabel(item),
    result: text.events[item.reviewResult],
    tone: tones[item.reviewResult],
  }));

  if (!open) return null;
  return <div className={theme.theme} data-colour-mode="app">
    <PracticePanel backLayer={false} title={text.title} language={interfaceLanguage} closeLabel={text.close} onClose={onReturnToTraining}>
      {visibleLoadState.status === "loading" ?
        <DelayedReadNotice><div className={activityStyle.state}><ReadPlaceholder label={text.loading} multiline/></div></DelayedReadNotice> : null}
      {(visibleLoadState.status === "error" || refreshFailed) ? <div className={`${activityStyle.state} ${stateStyle.error}`} role="alert">
        <p>{text.error}</p><button type="button" className={stateStyle.button} onClick={() => setRequestVersion(version => version + 1)}>{text.retry}</button>
      </div> : null}
      {visibleLoadState.status === "ready" && <RecentActivityList items={items} locale={interfaceLanguage} directionPlacement="right"
        onSelectItem={onOpenMeaning ? id=>{const item=visibleLoadState.items.find(item=>item.activityId===id);if(item)onOpenMeaning(item);} : undefined}
        scopeLabel={text.subtitle} emptyLabel={text.empty} listLabel={text.list} />}
      {visibleLoadState.status === "ready" && visibleLoadState.hasMore && <div className={activityStyle.state}><p className={stateStyle.notice}>{text.truncated}</p></div>}
    </PracticePanel>
  </div>;
}
