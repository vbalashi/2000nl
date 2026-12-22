"use client";
import React, { useState } from "react";
import { contextProgress } from "@/lib/training/availability/contextProgress";
import { useTrainingAvailability } from "@/lib/training/availability/useTrainingAvailability";
import Image from "next/image";
import { useCollectionPreviews } from "@/lib/collectionPreview";
import { formatMessage } from "@/lib/i18n/catalog";
import { previewArtUrl } from "@/lib/preview";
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

function Result({language, draft, name, coverage}: SourceProps & {coverage: ReturnType<typeof useTrainingCoverageState>}) {
  const {catalog, locale, refreshFailed, retry} = useWordMapCopy();
  const previews = useCollectionPreviews();
  const preview = (draft.materialMode ?? "collection") === "collection"
    ? previews.find(item => item.language === language && draft.listValue === "curated:" + item.listId)
    : undefined;
  const art = preview && previewArtUrl(preview);
  const [failed, setFailed] = useState<string>();
  return <div className={styles.result}>
    <div className={styles.resultArt} aria-hidden="true">
      {art && failed !== art
        ? <Image src={art} width={62} height={62} alt="" unoptimized onError={() => setFailed(art)} />
        : monogram(name, locale)}
    </div>
    <div>
      <strong>{name}</strong>
      <div aria-live="polite" aria-busy={coverage.status === "loading"}>
        {coverage.status === "ready"
          ? formatMessage(catalog.features.trainingCollections.cover.startedProgress, {started:coverage.started, total:coverage.total})
          : coverage.status === "loading" ? catalog.features.trainingSetup.calculating
          : coverage.status === "error" ? <button type="button" onClick={coverage.retry} aria-label={refreshFailed + " " + retry}>{retry}</button>
          : refreshFailed}
      </div>
    </div>
  </div>;
}
