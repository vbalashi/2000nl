"use client";

import React, { useEffect, useRef, useState } from "react";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { BuilderChoice } from "@/components/practice/builder/BuilderChoice";
import { localizedField } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { withPlatformRequestTimeout } from "@/lib/platform/platformFetchWithTimeout";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import type { TrainingSetupOption } from "@/lib/training/setups/availability";
import { VIDEO_LABEL_BATCH, videoText, type VideoLabel } from "@/lib/training/youtubeSources";
import { getUiMessages } from "@/lib/uiMessages";
import s from "./youtubeActivityFilter.module.css";

type Video = TrainingSetupOption & { youtubeId: string };
type Props = {
  ownerId?: string;
  locale: OnboardingLanguage;
  sources: TrainingSetupOption[];
  selected: string;
  visible: boolean;
  onChange: (value: string) => void;
};

function readAccountJson(ownerId: string, url: string, signal: AbortSignal, ids?: string[]) {
  return withPlatformRequestTimeout(async requestSignal => {
    const headers = await authenticatedJsonHeaders(ownerId);
    if (requestSignal.aborted) throw new DOMException("Aborted", "AbortError");
    const response = await fetch(url, {
      headers, signal: requestSignal, cache: "no-store",
      ...(ids ? { method: "POST", body: JSON.stringify(ids) } : {}),
    });
    if (!response.ok) throw new Error("activity_unavailable");
    return response.json();
  }, signal);
}

function StartedWords({ ownerId, sourceId, locale }: { ownerId: string; sourceId: string; locale: OnboardingLanguage }) {
  const copy = getUiMessages(locale).trainingHistory;
  const [words, setWords] = useState(new Map<string, string>());
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const query = new URLSearchParams({ sourceId, action: "start-learning", limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const page = await readAccountJson(ownerId, "/api/platform/v1/learning/activity?" + query, signal);
      const entries = new Map<string, string>();
      for (const event of page.items) {
        const word = videoText(event.selection?.clickedForm);
        if (event.action === "start-learning" && event.source?.id === sourceId &&
            event.entry?.id && word && !entries.has(event.entry.id)) entries.set(event.entry.id, word);
      }
      if (signal.aborted) return;
      setWords(previous => {
        const merged = new Map(previous);
        for (const [id, word] of entries) if (!merged.has(id)) merged.set(id, word);
        return merged;
      });
      setNext(page.nextCursor && page.nextCursor !== cursor ? page.nextCursor : null);
      setState("ready");
    }
    void load().catch(() => { if (!signal.aborted) setState("failed"); });
    return () => controller.abort();
  }, [ownerId, sourceId, attempt, cursor]);
  return <p role="status">
    {words.size > 0 && <><strong>{copy.events.learning_started}</strong> · <bdi>{Array.from(words.values()).join(" · ")}</bdi>{" "}</>}
    {state === "loading" && copy.loading}
    {state === "failed" && <>{copy.error} <button type="button" onClick={() => {
      setState("loading");
      retry(value => value + 1);
    }}>{copy.retry}</button></>}
    {state === "ready" && next && <button type="button" onClick={() => {
      setState("loading");
      setCursor(next);
    }}>{localizedField("libraryOrganization", "moreResults")[locale]}</button>}
  </p>;
}

// One editor instance belongs to one account. Labels stay here, never in the
// saved training or a shared cache. Only the explicit button starts a lookup.
export function YouTubeActivityFilter({ ownerId, locale, sources, selected, visible, onChange }: Props) {
  const { trainingBuilder: copy } = getUiMessages(locale);
  const videos = sources.filter((source): source is Video => Boolean(source.youtubeId));
  const current = videos.find(video => video.value === selected);
  const [expanded, setExpanded] = useState(Boolean(current || selected === "kind:youtube"));
  const [labels, setLabels] = useState<Record<string, VideoLabel>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState<string[]>([]);
  const request = useRef<AbortController>();
  useEffect(() => {
    if (expanded && visible) return () => request.current?.abort();
    setLoading(false);
  }, [expanded, visible]);
  const idOf = (video: Video) => video.value.slice("source:".length);
  const query = search.trim().toLocaleLowerCase(locale);
  const groups = new Map<string, Video[]>();
  for (const video of videos) {
    const label = labels[idOf(video)];
    if (query && ![video.youtubeId, video.label, label?.title, label?.channel, label?.channelId]
      .some(value => value?.toLocaleLowerCase(locale).includes(query))) continue;
    const key = label?.channelId || (label ? video.value : "");
    const group = groups.get(key) ?? [];
    group.push(video);
    groups.set(key, group);
  }
  const missing = Array.from(groups.values()).flat().map(idOf).filter(id => !labels[id]);
  async function loadChannels() {
    if (!ownerId || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = controller.signal;
    setRequested(missing);
    setLoading(true);
    try {
      for (let i = 0; i < missing.length && !signal.aborted; i += VIDEO_LABEL_BATCH) {
        const ids = missing.slice(i, i + VIDEO_LABEL_BATCH);
        const batch = await readAccountJson(ownerId, "/api/training/youtube-labels", signal, ids);
        if (signal.aborted) return;
        const found: Record<string, VideoLabel> = {};
        for (const id of ids) {
          const label = batch[id];
          if (label?.title && label.channel) found[id] = label;
        }
        setLabels(previous => ({...previous, ...found}));
      }
    } catch { /* The videos remain selectable by ID. */ }
    finally {
      request.current = undefined;
      if (!signal.aborted) setLoading(false);
    }
  }
  const titleOf = (video: Video) => labels[idOf(video)]?.title || video.label || video.youtubeId;
  return (
    <details className={s.filter} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{copy.youtube}{current && <> · <bdi>{titleOf(current)}</bdi></>}</summary>
      <p>{copy.activityHelp}</p>
      <SegmentedControl standard label={copy.activity}>
        <BuilderChoice active={selected === "all"} onClick={() => onChange("all")}>
          {localizedField("trainingBuilderActions", "all")[locale]}
        </BuilderChoice>
        <BuilderChoice active={selected === "kind:youtube"} onClick={() => onChange("kind:youtube")}>{copy.youtube}</BuilderChoice>
      </SegmentedControl>
      {current && ownerId && expanded && visible && <StartedWords key={ownerId + current.value} ownerId={ownerId}
        sourceId={idOf(current)} locale={locale}/>}
      {ownerId && missing.length > 0 && <p className={s.lookup}>
        <button type="button" disabled={loading} onClick={loadChannels}>
          {loading ? localizedField("libraryOrganization", "loading")[locale] : copy.loadChannels}
        </button><span>{copy.channelPrivacy}</span>
        {!loading && missing.some(id => requested.includes(id)) && <span role="status"> {copy.titlesUnavailable}</span>}
      </p>}
      {(videos.length > 1 || search) && <input type="search" aria-label={copy.findVideo} placeholder={copy.findVideo}
        value={search} onChange={event => setSearch(event.target.value)} />}
      {query && !groups.size && <p role="status">{copy.noVideos}</p>}
      {Array.from(groups, ([id, group]) => {
        const channel = labels[idOf(group[0])]?.channel;
        return <div key={id} className={s.channel} role="group" aria-label={channel || copy.youtube}>
          {channel && <h3><bdi>{channel}</bdi>{id.startsWith("@") && <small> <bdi>{id}</bdi></small>}</h3>}
          <div className={s.choices}>
            {group.map(video => <BuilderChoice key={video.value} active={selected === video.value}
              onClick={() => onChange(video.value)}>
              <bdi>{titleOf(video)}</bdi>
              {titleOf(video) !== video.youtubeId && <small> · <bdi>{video.youtubeId}</bdi></small>}
            </BuilderChoice>)}
          </div>
        </div>;
      })}
    </details>
  );
}
