"use client";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useState } from "react";
import { contextProgress } from "@/lib/training/availability/contextProgress";
import { useTrainingAvailability } from "@/lib/training/availability/useTrainingAvailability";
import Image from "next/image";
import { useCollectionPreviews } from "@/lib/collectionPreview";
import { formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import { previewArtUrl } from "@/lib/preview";
import { useAccountRead } from "@/lib/training/activity/useAccountRead";
import { useTrainingCoverageState } from "@/lib/training/activity/useTrainingCoverage";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { monogram } from "@/components/practice/CollectionCover";
import { useWordMapCopy } from "./copy";
import styles from "./progress.module.css";

type SourceProps = {
  sessionId?: string | null;
  owner: string; language: string; draft: TrainingSetupDraft; name: string;
};

export function TrainingSourceResult(props: SourceProps) {
  return props.draft.family === "word-in-context" ? <ContextResult {...props} /> : <MaterialResult {...props} />;
}

function ContextResult(props: SourceProps) {
  const {owner, language, draft, sessionId} = props;
  const data = useTrainingAvailability({ownerId:owner, recipe:{languageCode:language, draft}, refresh:sessionId ?? "completed"});
  if (data.status === "ready" && !data.refreshing && !data.refreshFailed) {
    const {totalMeanings, totalCards, newCards} = data.value;
    const counts = contextProgress(totalMeanings, totalCards, newCards);
    if (counts) return <Result {...props} coverage={{status:"ready", ...counts}} />;
  }
  const failed = data.status === "error" || (data.status === "ready" && !data.refreshing);
  return <Result {...props} coverage={failed ? {status:"error", retry:data.reload} : {status:"loading"}} />;
}

function MaterialResult(props: SourceProps) {
  const {owner, language, draft} = props;
  const previews = useCollectionPreviews();
  const onMap = (draft.materialMode ?? "collection") === "collection" && (draft.listValue.startsWith("user:") ||
    previews.some(item => item.language === language && draft.listValue === "curated:" + item.listId));
  const coverage = useTrainingCoverageState(owner, language, draft, onMap);
  return <Result {...props} coverage={coverage} />;
}

function parseStarts(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.sessionId !== "string") return null;
  const count = row.newMeanings;
  return count === null || (typeof count === "number" && Number.isSafeInteger(count) && count >= 0)
    ? {sessionId:row.sessionId, count} : null;
}

function Result({owner, sessionId, language, draft, name, coverage}: SourceProps & {coverage: ReturnType<typeof useTrainingCoverageState>}) {
  const {catalog, locale, refreshFailed, retry} = useWordMapCopy();
  const previews = useCollectionPreviews();
  const preview = (draft.materialMode ?? "collection") === "collection"
    ? previews.find(item => item.language === language && draft.listValue === "curated:" + item.listId)
    : undefined;
  const art = preview && previewArtUrl(preview);
  const [failed, setFailed] = useState<string>();
  const starts = useAccountRead("/api/training/word-progress?session=" + encodeURIComponent(sessionId ?? ""),
    owner, parseStarts, Boolean(sessionId), 0);
  // A stale or missing receipt must never become a badge for another run.
  const gain = starts.status === "ready" && !starts.refreshing && !starts.refreshFailed &&
    starts.value.sessionId === sessionId && coverage.status === "ready" &&
    starts.value.count !== null && starts.value.count > 0 &&
    starts.value.count <= coverage.started ? starts.value.count : undefined;
  const badge = gain && formatPluralMessage(locale, gain, catalog.features.trainingCompletion.newMeanings);
  return <div className={styles.result}>
    <div className={styles.resultArt} aria-hidden="true">
      {art && failed !== art
        ? <Image src={art} width={62} height={62} alt="" unoptimized onError={() => setFailed(art)} />
        : monogram(name, locale)}
    </div>
    <div className={styles.resultDetails}>
      <strong>{name}</strong>
      <div className={styles.resultLine} aria-live="polite" aria-busy={coverage.status === "loading"}>
        {coverage.status === "ready"
          ? <><span className={coverage.total >= 1000 ? styles.largeTotal : undefined}>
                <span>{formatMessage(catalog.features.trainingCollections.cover.startedProgress, {started:coverage.started, total:coverage.total})}</span>
                {coverage.total >= 1000 && <bdi dir="ltr" aria-hidden="true">{coverage.started} / {coverage.total}</bdi>}
              </span>
              {badge && <bdi className={styles.resultGain}>
                <span>{badge}</span>
                <span aria-hidden="true">+{new Intl.NumberFormat(locale).format(gain)}</span>
              </bdi>}</>
          : coverage.status === "loading" ? <ReadPlaceholder label={catalog.features.trainingSetup.calculating} inline/>
          : coverage.status === "error" ? <button type="button" onClick={coverage.retry} aria-label={refreshFailed + " " + retry}>{retry}</button>
          : refreshFailed}
      </div>
    </div>
  </div>;
}
