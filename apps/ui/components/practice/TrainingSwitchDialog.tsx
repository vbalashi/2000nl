"use client";

import React from "react";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import { ActionButton } from "./ui/ActionButton";
import { DialogSurface } from "./ui/DialogSurface";
import overlays from "./library/libraryOverlays.module.css";
import s from "./trainingOverview.module.css";

export type PausedTraining = {sessionId:string; name:string; progress:string; canContinue:boolean};

export function TrainingSwitchDialog({language, paused, name, canLaunch, unavailableReason, edit, resumeLabel, onResume, onLaunch, onClose}: {
  language: OnboardingLanguage;
  paused: PausedTraining;
  name: string;
  canLaunch: boolean;
  unavailableReason?: string;
  edit?: {label:string; onClick:() => void};
  resumeLabel?: string;
  onResume: () => void;
  onLaunch: () => void;
  onClose: () => void;
}) {
  const title = React.useId();
  const more = getInterfaceCatalog(language).features.trainingCollections.overview;
  const copy = getUiMessages(language);
  return <DialogSurface className={overlays.dialog} aria-labelledby={title} onDismiss={onClose}>
    <div className={s.switchTraining}>
      <h2 id={title}>{formatUiMessage(more.paused, {name:paused.name})}</h2>
      <p>{formatUiMessage(more.replace, {progress:paused.progress})}</p>
      <ActionButton variant="primary" disabled={!paused.canContinue} onClick={onResume}>{resumeLabel ?? copy.trainingOverview.continue}</ActionButton>
      <ActionButton disabled={!canLaunch} onClick={onLaunch}>{formatUiMessage(copy.trainingOverview.startNamed,{name})}</ActionButton>
      {!canLaunch && unavailableReason && <p>{unavailableReason}</p>}
      {edit && <ActionButton onClick={edit.onClick}>{edit.label}</ActionButton>}
      <ActionButton onClick={onClose}>{copy.builder.cancel}</ActionButton>
    </div>
  </DialogSurface>;
}
