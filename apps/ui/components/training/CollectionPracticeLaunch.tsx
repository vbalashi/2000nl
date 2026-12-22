"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CollectionPreview } from "@/lib/collectionPreview";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getUiMessages } from "@/lib/uiMessages";
import { getWordMapCopy } from "@/components/words/copy";
import { TrainingSwitchDialog, type PausedTraining } from "@/components/practice/TrainingSwitchDialog";
import { useNewTrainingMaterial } from "@/components/practice/material/useNewTrainingMaterial";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { DelayedReadNotice } from "@/components/system/DelayedReadNotice";
import overlays from "@/components/practice/library/libraryOverlays.module.css";
import s from "@/components/practice/trainingOverview.module.css";

type Props = {
  language: OnboardingLanguage;
  collection: Pick<CollectionPreview, "title">;
  readiness: "waiting" | "error" | "ready";
  available: boolean;
  curated?: {languageCode:string; value:string};
  paused?: PausedTraining;
  onStart: () => Promise<"started" | "empty" | "failed">;
  onContinue: () => Promise<boolean> | void;
  onStarted: () => void;
  onRetryRecovery: () => void;
  onClose: () => void;
};

// One mounted request per Play. A late resume must be resolved before claiming a new run.
export function CollectionPracticeLaunch({
  collection, language, readiness: recovery, available: readable, curated, paused, onStart, onContinue, onStarted, onRetryRecovery, onClose,
}: Props) {
  // Check the same new-run catalog as Setup before a direct start can
  // supersede a paused run. Readable Picks are not necessarily trainable.
  const material = useNewTrainingMaterial({
    languageCode: curated?.languageCode, interfaceLanguage: language, languages: [], dictionaries: [],
    lists: curated ? [{value:curated.value, label:collection.title}] : [],
  });
  const check = curated && readable && recovery === "ready";
  const readiness = !check ? recovery : material.status === "loading" ? "waiting" : material.status;
  const available = readable && (!curated || material.lists.some(item => item.value === curated.value));
  const [phase, setPhase] = useState<"waiting" | "starting" | "failed" | "empty">("waiting");
  const dispatched = useRef(false);
  const prompted = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const launch = React.useCallback(async (resume: boolean) => {
    if (dispatched.current) return;
    dispatched.current = true;
    setPhase("starting");
    try {
      const result = resume ? (await onContinue() === false ? "failed" : "started") : await onStart();
      if (!mounted.current) return;
      if (result === "started") onStarted();
      else setPhase(result);
    } catch {
      if (mounted.current) setPhase("failed");
    }
  }, [onStart, onContinue, onStarted]);

  useEffect(() => {
    if (phase !== "waiting" || readiness !== "ready") return;
    if (paused) prompted.current = true;
    // Losing the paused run in another tab is not consent to start a new one.
    else if (prompted.current) onClose();
    else if (available) void launch(false);
  }, [phase, readiness, available, paused, launch, onClose]);

  const {trainingOverview: copy, builder} = getUiMessages(language);
  const words = getWordMapCopy(language);
  if (phase === "waiting" && readiness === "ready" && paused) {
    return <TrainingSwitchDialog language={language} paused={paused} name={collection.title}
      canLaunch={available} unavailableReason={copy.sourceUnavailable} onClose={onClose}
      onResume={() => void launch(true)} onLaunch={() => void launch(false)} />;
  }
  const recovering = phase === "waiting" && readiness === "error";
  const error = phase === "empty" ? words.emptyPlan
    : phase === "failed" || recovering ? words.launchFailed
    : phase === "waiting" && readiness === "ready" && !available ? copy.sourceUnavailable : undefined;
  const busy = phase === "starting";
  const status = <DialogSurface className={overlays.dialog} aria-label={collection.title}
    onDismiss={busy ? () => {} : onClose}>
    <div className={s.switchTraining}>
      <h2>{collection.title}</h2>
      <p role={error ? "alert" : "status"}>{error ?? copy.loading}</p>
      {recovering && <ActionButton variant="primary" onClick={check ? material.reload : onRetryRecovery}>{copy.retry}</ActionButton>}
      {!busy && <ActionButton onClick={onClose}>{builder.cancel}</ActionButton>}
    </div>
  </DialogSurface>;
  return error ? status : <DelayedReadNotice>{status}</DelayedReadNotice>;
}
