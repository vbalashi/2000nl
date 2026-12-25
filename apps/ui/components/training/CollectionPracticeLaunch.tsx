"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CollectionPreview } from "@/lib/collectionPreview";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getUiMessages } from "@/lib/uiMessages";
import { getWordMapCopy } from "@/components/words/copy";
import { useNewTrainingMaterial } from "@/components/practice/material/useNewTrainingMaterial";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { DelayedReadNotice } from "@/components/system/DelayedReadNotice";
import { useTrainingSourceReferences } from "@/components/library/sharing/useTrainingSourceReferences";
import overlays from "@/components/practice/library/libraryOverlays.module.css";
import s from "@/components/practice/trainingOverview.module.css";

type Props = {
  language: OnboardingLanguage;
  collection: Pick<CollectionPreview, "title">;
  readiness: "waiting" | "error" | "ready";
  available: boolean;
  curated?: {languageCode:string; value:string};
  collectionValue?: string;
  onStart: () => Promise<"started" | "empty" | "failed">;
  onStarted: () => void;
  onRetryRecovery: () => void;
  alternatives?: React.ReactNode;
  onClose: () => void;
};

// One mounted request per Play. A late resume must be resolved before claiming a new run.
export function CollectionPracticeLaunch({
  collection, language, readiness: recovery, available: readable, curated, collectionValue, onStart, onStarted, onRetryRecovery, onClose, alternatives,
}: Props) {
  // Received sources are fetched by ID when selected. Quick Train can open
  // before the setup editor has registered this collection in the catalog.
  const references = useTrainingSourceReferences(collectionValue ? [collectionValue] : []);
  // Check the same catalog as Setup. Readable Picks are not necessarily trainable.
  const material = useNewTrainingMaterial({
    languageCode: curated?.languageCode, interfaceLanguage: language, languages: [], dictionaries: [],
    lists: curated ? [{value:curated.value, label:collection.title}] : [],
  });
  const check = curated && readable && recovery === "ready";
  const sourceStatus = check ? material.status : references.status;
  const readiness = recovery !== "ready" ? recovery : sourceStatus === "loading" ? "waiting" : sourceStatus;
  const retryRecovery = recovery !== "ready" ? onRetryRecovery : check ? material.reload : references.refresh;
  const available = readable && (!curated || material.lists.some(item => item.value === curated.value));
  const [phase, setPhase] = useState<"waiting" | "starting" | "failed" | "empty">("waiting");
  const dispatched = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const launch = React.useCallback(async () => {
    if (dispatched.current) return;
    dispatched.current = true;
    setPhase("starting");
    try {
      const result = await onStart();
      if (!mounted.current) return;
      if (result === "started") onStarted();
      else setPhase(result);
    } catch {
      if (mounted.current) setPhase("failed");
    }
  }, [onStart, onStarted]);

  useEffect(() => {
    if (phase === "waiting" && readiness === "ready" && available) void launch();
  }, [phase, readiness, available, launch]);

  const {trainingOverview: copy, builder} = getUiMessages(language);
  const words = getWordMapCopy(language);
  const recovering = phase === "waiting" && readiness === "error";
  const error = phase === "empty" ? words.emptyPlan
    : phase === "failed" || recovering ? words.launchFailed
    : phase === "waiting" && readiness === "ready" && !available ? copy.sourceUnavailable : undefined;
  const busy = phase === "starting";
  const status = <DialogSurface className={overlays.dialog} aria-label={collection.title}
    onDismiss={busy ? () => {} : onClose}>
    <div className={s.switchTraining}>
      <h2>{collection.title}</h2>
      {error ? <p role="alert">{error}</p> : <ReadPlaceholder label={copy.loading}/>}
      {recovering && <ActionButton variant="primary" onClick={retryRecovery}>{copy.retry}</ActionButton>}
      {alternatives && error && <>
        {phase === "failed" && <ActionButton variant="primary" onClick={() => {
          dispatched.current = false;
          setPhase("waiting");
        }}>{copy.retry}</ActionButton>}
        {alternatives}
      </>}
      {!busy && <ActionButton onClick={onClose}>{builder.cancel}</ActionButton>}
    </div>
  </DialogSurface>;
  return error ? status : <DelayedReadNotice>{status}</DelayedReadNotice>;
}
