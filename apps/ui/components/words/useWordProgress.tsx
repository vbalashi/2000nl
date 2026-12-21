"use client";
import { useWordMapCopy } from "@/components/words/copy";
import React, {useCallback, useEffect, useRef, useState} from "react";
import type { AppDestination, ProgressLocation } from "@/components/navigation/appDestination";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import { WordGlimpse } from "./WordMap";
import { progressPath, readPreference, readProgress, readRun, savePreference, scoreChange, writeRun } from "./progressClient";
import type { WordSummary, WordTopic } from "./types";
import type { MapControl } from "./ProgressMap";
import styles from "./progress.module.css";

type Options = {
  enabled: boolean;
  owner: string;
  language: string;
  destination: AppDestination;
  progress: ProgressLocation;
  onNavigate: (destination: AppDestination, progress?: ProgressLocation, mode?: "replace") => void;
  sessionId?: string | null;
  lists: {value:string; label:string; disabled?:boolean}[];
  inSession: boolean;
  finished: boolean;
  paused: MapControl["paused"];
  blocked: boolean;
  launch: (topic: WordTopic) => ReturnType<MapControl["onLaunch"]>;
  resume?: () => Promise<boolean | void> | void;
  canLaunch?: (topic: WordTopic) => boolean;
  exit: () => void;
  onFindWords?: () => void;
};

export function useWordProgress(options: Options) {
  const wordsCopy = useWordMapCopy();
  const {owner, language, destination, enabled, progress, onNavigate, paused, sessionId, inSession, finished} = options;
  const scope = "2000nl:words:" + owner + ":" + language;
  const [choice, setChoice] = useState<{scope:string; key:string}>();
  const goal = choice?.scope === scope ? choice.key : readPreference(scope + ":goal") ?? "uA2";
  const [last, setLast] = useState<{scope:string; view:ProgressLocation["view"]}>();
  const tab = last?.scope === scope ? last.view : readPreference(scope + ":tab");
  useEffect(() => {
    if (!enabled || destination !== "statistics") return;
    savePreference(scope + ":tab", progress.view);
    setLast({scope, view:progress.view});
  }, [enabled, scope, destination, progress.view]);
  const navigate: MapControl["navigate"] = (location, mode) => {
    const next = location.view === "words" && !location.goal && (destination !== "statistics" || progress.view !== "words")
      ? { ...location, goal }
      : location;
    if (mode === "replace") onNavigate("statistics", next, mode);
    else onNavigate("statistics", next);
  };
  const confirmGoal = useCallback((key: string) => {
    if (enabled && destination === "statistics" && progress.view === "words" && progress.goal !== key) {
      onNavigate("statistics", { ...progress, goal: key }, "replace");
    }
  }, [destination, enabled, onNavigate, progress]);
  const saveGoal = useCallback((key: string) => {
    savePreference(scope + ":goal", key);
    setChoice({scope,key});
  }, [scope]);
  const [refresh, retry] = useState(0);
  const runKey = scope + ":run";
  const run = enabled ? readRun(runKey, sessionId) : undefined;
  const target = run?.target;
  const material = target && options.lists.find(item => !item.disabled &&
    (item.value === "curated:" + target.topic || item.value === "user:" + target.topic));
  const resultGoal = inSession && finished && run?.before ? run.before.key : goal;
  const path = progressPath(language, resultGoal, undefined, undefined, undefined, wordsCopy.locale);
  const read = useCallback((signal:AbortSignal) => readProgress<WordSummary>(owner, path, signal), [owner, path]);
  const readKey = inSession && finished ? path + ":result:" + sessionId : path;
  const data = useRetainedAccountRead(readKey, owner, read,
    enabled && destination === "training" && (!inSession || finished), refresh);
  const summary = data.status === "ready" && !data.refreshFailed ? data.value : null;
  const current = useRef({scope, destination, progress});
  current.current = {scope, destination, progress};
  const requested = useRef<{scope:string; summary:WordSummary; topic:string}>();
  function onStart(id: string, resumeTopicFromSessionId?: string) {
    if (!enabled) return;
    const source = requested.current?.scope === scope ? requested.current : undefined;
    const target = source ? { goal: source.summary.goal.key, topic: source.topic }
      : readRun(runKey, resumeTopicFromSessionId)?.target;
    const latest = target?.goal && summary?.goal.key !== target.goal ? null : summary;
    const start = source?.summary ?? latest;
    writeRun(runKey, {
      id,
      before: start ? {key:start.goal.key, known:start.goal.known, version:start.version} : undefined,
      target,
    });
  }
  const resultSummary = data.status === "ready" && !data.refreshing ? summary : null;
  const delta = resultSummary ? scoreChange(run, resultSummary) : undefined;
  const map: MapControl | undefined = enabled ? {
    location: progress, goal, navigate, confirmGoal, saveGoal, paused, blocked:options.blocked, canLaunch:options.canLaunch, onFindWords:options.onFindWords,
    async onResume() {
      if (options.blocked || !options.resume) return false;
      const resumed = await options.resume();
      const now = current.current;
      if (resumed !== false && now.scope === scope && now.destination === destination && now.progress === progress) onNavigate("training");
      return resumed !== false;
    },
    async onLaunch(page) {
      if (!page.topic || requested.current || options.blocked) return "failed";
      const topic = page.topic;
      requested.current = {scope, summary:page, topic:topic.id};
      try {
        const outcome = await options.launch(topic);
        if (outcome === "started") {
          // A slow launch must not pull the learner away from a newer destination.
          const now = current.current;
          if (now.scope === scope && now.destination === destination && now.progress === progress) {
            onNavigate("training");
          }
        }
        return outcome;
      } finally { requested.current = undefined; }
    },
  } : undefined;
  const open = () => navigate({view:"words", goal:summary?.goal.key});
  function returnToTopic() {
    if (!target) return false;
    options.exit();
    navigate({ view: "words", ...target });
    return true;
  }
  return {
    map, onStart, returnToTopic, fromTopic: Boolean(target),
    navigate: (next: AppDestination) => {
      if (enabled && next === "statistics") {
        if (destination !== "statistics") navigate({view:tab === "statistics" ? "statistics" : "words"});
        else if (progress.topic || progress.entry) navigate({view:"words", goal:progress.goal});
      } else onNavigate(next);
    },
    glimpse: !enabled ? null : summary ? <WordGlimpse goal={summary.goal} onOpen={open}/> :
      data.status === "loading" ? <WordGlimpse /> :
      data.status === "error" || (data.status === "ready" && data.refreshFailed) ? <WordGlimpse onRetry={() => retry(n => n+1)} /> : null,
    result: enabled && finished && (target || resultSummary) ?
      <button type="button" className={styles.result} onClick={() => {
        if (returnToTopic()) return;
        options.exit();
        navigate({ view: "words", goal: resultSummary?.goal.key });
      }}>
        {resultSummary && <span>{wordsCopy.score(resultSummary.goal)}</span>}
        {delta !== undefined && delta !== 0 && <span>{wordsCopy.gain(delta)}</span>}
        <strong>{material ? wordsCopy.returnTo(material.value.startsWith("user:"), material.label) : wordsCopy.title}</strong>
      </button> : null,
  };
}
