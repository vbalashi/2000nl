"use client";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { useWordMapCopy } from "@/components/words/copy";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { ProgressLocation } from "@/components/navigation/appDestination";
import { useTrainingAvailability } from "@/lib/training/availability/useTrainingAvailability";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import { TopicGamePractice } from "./TopicGamePractice";
import { WaitingStars } from "./WaitingStars";
import { WordMap } from "./WordMap";
import { progressPath, readProgress, topicDraft } from "./progressClient";
import type { WordEntry, WordHistory, WordPage } from "./types";
import styles from "./progress.module.css";

export type MapControl = {
  location: ProgressLocation;
  goal?: string;
  navigate: (location: ProgressLocation, mode?: "replace") => void;
  confirmGoal: (key: string) => void;
  saveGoal: (key: string) => void;
  blocked: boolean;
  canLaunch?: (topic: NonNullable<WordPage["topic"]>) => boolean;
  onFindWords?: () => void;
  onOpenTopicLibrary?: (topic: NonNullable<WordPage["topic"]>) => void;
  onLaunch: (page: WordPage) => Promise<"started" | "empty" | "failed">;
};

type ProgressMapProps = {
  owner: string; language: string; control: MapControl; tabs: React.ReactNode; open?: boolean;
};

// Clear the preceding page and pending actions when the account or learning language changes.
export function ProgressMap(props: ProgressMapProps) {
  return <AccountMap key={props.owner + ":" + props.language} {...props} />;
}

function AccountMap({owner, language, control, tabs, open = true}: ProgressMapProps) {
  const wordsCopy = useWordMapCopy();
  const { preferences: { defaultSessionSize } } = useTrainingInteractions();
  const { location, navigate, confirmGoal, saveGoal, blocked, onLaunch } = control;
  const goal = location.goal ?? (location.topic ? undefined : control.goal);
  const path = progressPath(language, goal, location.topic, undefined, "map", wordsCopy.locale);
  const [revision, retry] = useState(0);
  const [failure, setFailure] = useState<{ path: string; reason: "empty" | "failed" }>();
  const [pending, setPending] = useState<string>();
  const pendingRef = useRef(false);
  const [requestedGoal, setRequestedGoal] = useState<{ key: string; from: MapControl["location"] }>();
  const read = useCallback((signal: AbortSignal) =>
    readProgress<WordPage>(owner, path, signal), [owner, path]);
  const confirmingChoice = !!requestedGoal && requestedGoal.key === location.goal && !location.topic && !location.entry;
  // An explicit choice can finish saving after the learner returns to Training.
  const data = useRetainedAccountRead(path, owner, read, open || confirmingChoice, revision);
  const previous = useRef<WordPage | null>(null);
  const lastGoal = useRef<string>();
  const confirmedPage = data.status === "ready" && !data.refreshing && !data.refreshFailed ? data.value : null;
  const page = data.status === "loading" ? previous.current
    : data.status === "ready" && !data.refreshFailed ? data.value : null;
  useEffect(() => { previous.current = page; }, [page]);
  const readSettled = data.status === "error" || data.status === "ready" && !data.refreshing;
  useEffect(() => {
    if (requestedGoal) {
      if (confirmingChoice) {
        if (confirmedPage?.goal.key === requestedGoal.key) saveGoal(requestedGoal.key);
        if (confirmedPage || (!open && readSettled)) setRequestedGoal(undefined);
      } else if (!open || location !== requestedGoal.from) {
        // The menu's Back layer can still be closing while the original route is visible.
        setRequestedGoal(undefined);
      }
    }
    if (!open || !confirmedPage) return;
    if (!confirmedPage.topic) lastGoal.current = confirmedPage.goal.key;
    if (confirmedPage.goal.key !== location.goal) confirmGoal(confirmedPage.goal.key);
  }, [confirmGoal, confirmingChoice, confirmedPage, location, open, readSettled, requestedGoal, saveGoal]);
  useEffect(() => { setFailure(undefined); }, [path]);
  const topic = page?.topic;
  const availability = useTrainingAvailability({
    ownerId: owner,
    recipe: open && topic ? {languageCode:language, draft:topicDraft(topic, undefined, defaultSessionSize)} : null,
    refresh: page?.version,
  });
  const loadEntry = useCallback(async (id: string, signal?: AbortSignal) => {
    const response = await readProgress<WordEntry>(owner, progressPath(language, goal, location.topic, id, "map", wordsCopy.locale), signal);
    if (!response || response.id !== id) throw new Error("entry_unavailable");
    return response;
  }, [owner, language, goal, location.topic, wordsCopy.locale]);
  const loadHistory = useCallback(async (id: string, signal: AbortSignal) => {
    const response = await readProgress<WordHistory>(owner, progressPath(language, goal, location.topic, id, "history", wordsCopy.locale), signal);
    if (!response || response.id !== id) throw new Error("history_unavailable");
    return response;
  }, [owner, language, goal, location.topic, wordsCopy.locale]);
  if (!open) return null;
  const back = () => navigate({view:"words", goal:page?.goal.key ?? location.goal});
  if (!page) {
    const loading = data.status === "loading";
    const failed = data.status === "error" || data.status === "ready" && data.refreshFailed;
    const fallback = lastGoal.current;
    return <>
      <div className={styles.tabs}>{tabs}</div>
      <div className={styles.message} role="status">
        {loading ? <><span className="sr-only">{wordsCopy.loadingMap}</span><WaitingStars /></>
          : <p>{failed ? wordsCopy.refreshFailed : location.topic ? wordsCopy.unavailableTopic : wordsCopy.empty}</p>}
        {failed && <button onClick={() => retry(n => n + 1)}>{wordsCopy.retry}</button>}
        {failed && !location.topic && fallback && fallback !== goal &&
          <button onClick={() => navigate({view:"words", goal:fallback}, "replace")}>{wordsCopy.previousGoal}</button>}
        {!loading && location.topic && <button onClick={back}>{wordsCopy.backToMap}</button>}
      </div>
    </>;
  }
  const empty = availability.status === "ready" && !availability.refreshFailed && !availability.refreshing &&
    !availability.value.newCards && !availability.value.dueToday;
  const noCards = availability.status === "ready" && availability.value.totalReviews > 0
    ? wordsCopy.onSchedule
    : wordsCopy.noCards;
  const busy = !!pending || data.status !== "ready" || data.refreshing;
  const error = failure?.path === path ? failure.reason : undefined;
  const unavailable = !!topic && control.canLaunch?.(topic) === false;
  const disabled = blocked || busy || unavailable || empty || error === "empty";
  const notice = unavailable ? wordsCopy.catalog.ui.trainingOverview.sourceUnavailable
    : empty ? noCards : error === "empty" ? wordsCopy.emptyPlan : undefined;
  const launch = async () => {
    if (disabled || pendingRef.current || !topic) return;
    pendingRef.current = true;
    setPending(path);
    setFailure(undefined);
    try {
      const result = await onLaunch(page);
      if (result !== "started") setFailure({path, reason:result});
    } catch { setFailure({path, reason:"failed"}); }
    finally { pendingRef.current = false; setPending(undefined); }
  };
  const loading = data.status === "loading";
  const topicIds = [...new Set(confirmedPage?.entries?.map(entry => entry.id) ?? [])].sort();
  const topicGames = language === "nl" && topic && topic.id === location.topic && topicIds.length > 0
    ? <TopicGamePractice key={path + ":" + confirmedPage?.version} owner={owner}
        name={topic.title} ids={topicIds} defaultLength={defaultSessionSize} />
    : undefined;
  return <WordMap language={language} page={page} tabs={tabs} loading={loading} launching={pending === path}
    notice={pending ? undefined : notice}
    launchError={error === "failed" ? wordsCopy.launchFailed : undefined}
    disabled={disabled}
    topicGames={topicGames}
    onOpenTopicLibrary={topic && topic.id === location.topic && confirmedPage?.topic && control.onOpenTopicLibrary && !pending
      ? () => control.onOpenTopicLibrary?.(topic) : undefined}
    onFindWords={control.onFindWords} onLaunch={launch} savedGoalKey={control.goal}
    onGoal={key => {
      if (key === confirmedPage?.goal.key) {
        setRequestedGoal(undefined);
        saveGoal(key);
        return;
      }
      setRequestedGoal({ key, from: location });
      navigate({view:"words", goal:key});
    }}
    onTopic={id => id ? navigate({view:"words", goal:page.goal.key, topic:id}) : back()}
    selectedEntry={loading ? undefined : location.entry} onEntry={entry => navigate({...location,entry:entry ?? undefined})}
    loadHistory={loadHistory} loadEntry={loadEntry} />;
}
