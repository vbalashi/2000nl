"use client";
import { useWordMapCopy } from "@/components/words/copy";
import React, {useCallback, useEffect, useRef, useState} from "react";
import type { AppDestination, ProgressLocation } from "@/components/navigation/appDestination";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import { WordGlimpse } from "./WordMap";
import { progressPath, readPreference, readProgress, readRun, savePreference, writeRun, type RunTarget } from "./progressClient";
import type { WordSummary, WordTopic } from "./types";
import type { MapControl } from "./ProgressMap";
import { formatMessage } from "@/lib/i18n/catalog";
import { TrainingSourceResult } from "./TrainingSourceResult";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { trainingMaterialKey } from "@/lib/training/activity/material";

type Options = {
  enabled: boolean;
  owner: string;
  language: string;
  destination: AppDestination;
  progress: ProgressLocation;
  onNavigate: (destination: AppDestination, progress?: ProgressLocation, mode?: "replace") => void;
  sessionId?: string | null;
  sessionDraft?: TrainingSetupDraft;
  sessionName?: string;
  onReturnToPick?: (listId: string) => void;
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
  const pickId = target && "pick" in target ? target.pick : undefined;
  const topicId = target && "topic" in target ? target.topic : pickId;
  const material = topicId && options.lists.find(item => !item.disabled &&
    (item.value === "curated:" + topicId || (!pickId && item.value === "user:" + topicId)));
  const path = progressPath(language, goal, undefined, undefined, undefined, wordsCopy.locale);
  const read = useCallback((signal:AbortSignal) => readProgress<WordSummary>(owner, path, signal), [owner, path]);
  const data = useRetainedAccountRead(path, owner, read,
    enabled && destination === "training" && !inSession, refresh);
  const summary = data.status === "ready" && !data.refreshFailed ? data.value : null;
  const current = useRef({scope, destination, progress});
  current.current = {scope, destination, progress};
  const requested = useRef<{scope:string; target:RunTarget}>();
  function onStart(id: string, resumeTopicFromSessionId?: string) {
    if (!enabled) return;
    const target = requested.current?.scope === scope ? requested.current.target
      : readRun(runKey, resumeTopicFromSessionId)?.target;
    writeRun(runKey, {id, target});
  }
  async function launchPick(pick: string, start: () => ReturnType<MapControl["onLaunch"]>) {
    if (requested.current) return "failed" as const;
    requested.current = {scope, target:{pick}};
    try { return await start(); }
    finally { requested.current = undefined; }
  }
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
      requested.current = {scope, target:{goal:page.goal.key, topic:topic.id}};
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
    if ("pick" in target) options.onReturnToPick?.(target.pick);
    else navigate({ view: "words", ...target });
    return true;
  }
  return {
    map, onStart, launchPick, returnToTopic, fromTopic: Boolean(target),
    returnLabel: !target ? undefined : pickId
      ? formatMessage(wordsCopy.toPick, {name: material ? material.label : options.sessionName ?? wordsCopy.title})
      : material ? wordsCopy.returnTo(material.value.startsWith("user:"), material.label) : wordsCopy.title,
    navigate: (next: AppDestination) => {
      if (enabled && next === "statistics") {
        if (destination !== "statistics") navigate({view:tab === "statistics" ? "statistics" : "words"});
        else if (progress.topic || progress.entry) navigate({view:"words", goal:progress.goal});
      } else onNavigate(next);
    },
    glimpse: !enabled ? null : summary ? <WordGlimpse goal={summary.goal} onOpen={open}/> :
      data.status === "loading" ? <WordGlimpse /> :
      data.status === "error" || (data.status === "ready" && data.refreshFailed) ? <WordGlimpse onRetry={() => retry(n => n+1)} /> : null,
    result: enabled && finished && options.sessionDraft && (trainingMaterialKey(options.sessionDraft) || options.sessionDraft.family === "word-in-context")
      ? <TrainingSourceResult key={sessionId} sessionId={sessionId} owner={owner} language={language} draft={options.sessionDraft}
          name={material ? material.label : options.sessionName ?? wordsCopy.title} />
      : null,
  };
}
