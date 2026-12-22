"use client";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { useWordMapCopy } from "@/components/words/copy";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { ProgressLocation } from "@/components/navigation/appDestination";
import { useTrainingAvailability } from "@/lib/training/availability/useTrainingAvailability";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import { TrainingSwitchDialog } from "@/components/practice/TrainingSwitchDialog";
import { collectionProgress } from "@/components/practice/CollectionCover";
import { WaitingStars } from "./WaitingStars";
import { WordMap } from "./WordMap";
import { progressPath, readProgress, topicDraft } from "./progressClient";
import type { WordEntry, WordHistory, WordMapProps, WordPage } from "./types";
import styles from "./progress.module.css";

export type MapControl = {
  location: ProgressLocation;
  goal?: string;
  navigate: (location: ProgressLocation, mode?: "replace") => void;
  confirmGoal: (key: string) => void;
  saveGoal: (key: string) => void;
  paused?: WordMapProps["paused"];
  blocked: boolean;
  canLaunch?: (topic: NonNullable<WordPage["topic"]>) => boolean;
  onResume?: () => Promise<boolean>;
  onFindWords?: () => void;
  onLaunch: (page: WordPage) => Promise<"started" | "empty" | "failed">;
};

type ProgressMapProps = {
  owner: string; language: string; control: MapControl; tabs: React.ReactNode;
};

// Also scope the preceding page, pending actions and open dialog. None of
// these may survive a change of account or learning language.
export function ProgressMap(props: ProgressMapProps) {
  return <AccountMap key={props.owner + ":" + props.language} {...props} />;
}

function AccountMap({owner, language, control, tabs}: ProgressMapProps) {
  const wordsCopy = useWordMapCopy();
  const { preferences: { defaultSessionSize } } = useTrainingInteractions();
  const { location, navigate, confirmGoal, saveGoal, paused, blocked, onLaunch } = control;
  const goal = location.goal ?? (location.topic ? undefined : control.goal);
  const path = progressPath(language, goal, location.topic, undefined, "map", wordsCopy.locale);
  const [revision, retry] = useState(0);
  const [failure, setFailure] = useState<{ path: string; reason: "empty" | "failed" }>();
  const [pending, setPending] = useState<string>();
  const pendingRef = useRef(false);
  const [switchRequest, setSwitchRequest] = useState<{path:string; sessionId:string}>();
  const [requestedGoal, setRequestedGoal] = useState<string>();
  const read = useCallback((signal: AbortSignal) =>
    readProgress<WordPage>(owner, path, signal), [owner, path]);
  const data = useRetainedAccountRead(path, owner, read, true, revision);
  const previous = useRef<WordPage | null>(null);
  const lastGoal = useRef<string>();
  const confirmedPage = data.status === "ready" && !data.refreshing && !data.refreshFailed ? data.value : null;
  const page = data.status === "loading" ? previous.current
    : data.status === "ready" && !data.refreshFailed ? data.value : null;
  useEffect(() => { previous.current = page; }, [page]);
  useEffect(() => {
    if (requestedGoal) {
      const onRequestedOverview = requestedGoal === location.goal && !location.topic && !location.entry;
      if (onRequestedOverview && confirmedPage?.goal.key === requestedGoal) saveGoal(requestedGoal);
      if (!onRequestedOverview || confirmedPage) setRequestedGoal(undefined);
    }
    if (!confirmedPage) return;
    if (!confirmedPage.topic) lastGoal.current = confirmedPage.goal.key;
    if (confirmedPage.goal.key !== location.goal) confirmGoal(confirmedPage.goal.key);
  }, [confirmGoal, confirmedPage, location.entry, location.goal, location.topic, requestedGoal, saveGoal]);
  useEffect(() => { setFailure(undefined); setSwitchRequest(undefined); }, [path, paused?.sessionId, paused?.name]);
  const topic = page?.topic;
  const availability = useTrainingAvailability({
    ownerId: owner,
    recipe: topic ? {languageCode:language, draft:topicDraft(topic, undefined, defaultSessionSize)} : null,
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
  const launch = async () => {
    if (busy || pendingRef.current || blocked || !topic || control.canLaunch?.(topic) === false) return;
    pendingRef.current = true;
    setPending(path);
    setFailure(undefined);
    try {
      const result = await onLaunch(page);
      if (result !== "started") setFailure({path, reason:result});
    } catch { setFailure({path, reason:"failed"}); }
    finally { pendingRef.current = false; setPending(undefined); setSwitchRequest(undefined); }
  };
  const error = failure?.path === path ? failure.reason : undefined;
  const notice = topic && control.canLaunch?.(topic) === false ? wordsCopy.catalog.ui.trainingOverview.sourceUnavailable
    : empty ? noCards : error === "empty" ? wordsCopy.emptyPlan : undefined;
  const loading = data.status === "loading";
  const sessionId = paused?.sessionId ?? paused?.name;
  const showSwitch = !!paused && !!sessionId && switchRequest?.path === path && switchRequest.sessionId === sessionId;
  const resume = async () => {
    if (pendingRef.current || blocked || !control.onResume) return;
    pendingRef.current = true;
    setPending(path);
    try {
      if (paused?.retryCard) await paused.retryCard();
      else if (!await control.onResume()) setFailure({path, reason:"failed"});
    } catch { setFailure({path, reason:"failed"}); }
    finally { pendingRef.current = false; setPending(undefined); setSwitchRequest(undefined); }
  };
  return <><WordMap language={language} page={page} tabs={tabs} paused={paused} loading={loading} launching={pending === path}
    notice={paused || pending ? undefined : notice}
    launchError={error === "failed" ? wordsCopy.launchFailed : paused && error === "empty" ? wordsCopy.emptyPlan : undefined}
    disabled={blocked || busy || (!paused && !!topic && control.canLaunch?.(topic) === false)}
    onFindWords={control.onFindWords} onLaunch={() => {
      if (paused && sessionId) setSwitchRequest({path, sessionId});
      else void launch();
    }} savedGoalKey={control.goal}
    onGoal={key => {
      if (key === confirmedPage?.goal.key) {
        setRequestedGoal(undefined);
        saveGoal(key);
        return;
      }
      setRequestedGoal(key);
      navigate({view:"words", goal:key});
    }}
    onTopic={id => id ? navigate({view:"words", goal:page.goal.key, topic:id}) : back()}
    selectedEntry={loading ? undefined : location.entry} onEntry={entry => navigate({...location,entry:entry ?? undefined})}
    loadHistory={loadHistory} loadEntry={loadEntry} />
    {showSwitch && !pending && topic && paused && <TrainingSwitchDialog language={wordsCopy.locale}
      paused={{sessionId:sessionId!, name:paused.name,
        progress:collectionProgress(wordsCopy.locale, paused.completed, paused.total),
        canContinue:(paused.canContinue !== false || !!paused.retryCard) && !!control.onResume}}
      name={topic.title} resumeLabel={paused.retryCard ? wordsCopy.catalog.features.trainingSetup.retryCard : undefined}
      canLaunch={control.canLaunch?.(topic) !== false && !empty && error !== "empty"}
      unavailableReason={empty ? noCards : error === "empty" ? wordsCopy.emptyPlan : wordsCopy.catalog.ui.trainingOverview.sourceUnavailable}
      onClose={() => setSwitchRequest(undefined)} onResume={() => void resume()}
      onLaunch={() => void launch()} />}
  </>;
}
