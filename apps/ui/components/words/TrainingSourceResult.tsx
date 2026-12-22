"use client";
import React, { useState } from "react";
import Image from "next/image";
import { useCollectionPreviews } from "@/lib/collectionPreview";
import { formatMessage } from "@/lib/i18n/catalog";
import { previewArtUrl } from "@/lib/preview";
import { useTrainingCoverageState } from "@/lib/training/activity/useTrainingCoverage";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { monogram } from "@/components/practice/CollectionCover";
import { useWordMapCopy } from "./copy";
import styles from "./progress.module.css";

export function TrainingSourceResult({owner, language, draft, name}: {
  owner: string; language: string; draft: TrainingSetupDraft; name: string;
}) {
  const {catalog, locale, refreshFailed, retry} = useWordMapCopy();
  const previews = useCollectionPreviews();
  const preview = (draft.materialMode ?? "collection") === "collection"
    ? previews.find(item => item.language === language && draft.listValue === "curated:" + item.listId)
    : undefined;
  const art = preview && previewArtUrl(preview);
  const [failed, setFailed] = useState<string>();
  const coverage = useTrainingCoverageState(owner, language, draft, Boolean(preview || draft.listValue.startsWith("user:")));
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
