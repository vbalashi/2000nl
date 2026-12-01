"use client";
import { localizedSection } from "@/lib/i18n/catalog";

import React from "react";
import styles from "./trainingStatePanel.module.css";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getUiMessages } from "@/lib/uiMessages";
import { tourCopy } from "@/lib/onboarding/model";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { LearningLanguagesHelp } from "@/components/practice/material/LearningLanguagesHelp";
import { TrainingRecoveryLanguages, type TrainingRecoveryOptions } from "@/components/practice/TrainingRecoveryLanguages";

const copy = localizedSection("trainingSetupEmpty") satisfies Record<OnboardingLanguage, Record<string, string>>;

/** Empty/setup states cannot render the retired startup loading/error panel. */
export function TrainingSetupEmptyState({ interfaceLanguage, status, onSetUp, materialRecovery, recoveryOptions }: {
  interfaceLanguage: OnboardingLanguage;
  status: "empty" | "first-use";
  onSetUp: () => void;
  materialRecovery?: { onManageLanguages: () => void; onOpenLibrary: () => void };
  recoveryOptions?: TrainingRecoveryOptions;
}) {
  const t = copy[interfaceLanguage];
  const empty = status === "empty";
  const messages = getUiMessages(interfaceLanguage);
  return <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-10 md:px-8">
    <section role="status" data-context="training" aria-busy="false" aria-live="polite" className={styles.panel}
      data-onboarding={materialRecovery ? "launch-unavailable" : undefined}>
      <h1 className={styles.heading}>{materialRecovery || empty ? t.empty : t.firstUse}</h1>
      <p className={styles.body}>{materialRecovery ? tourCopy[interfaceLanguage].noStarterBody : empty ? t.emptyBody : t.firstUseBody}</p>
      {materialRecovery ? <div className={styles.recoveryActions}>
        <ActionButton variant="primary" onClick={materialRecovery.onManageLanguages}>{messages.settings.learningLanguages}</ActionButton>
        <ActionButton onClick={materialRecovery.onOpenLibrary}>{messages.navigation.library}</ActionButton>
        <TrainingRecoveryLanguages language={interfaceLanguage} options={recoveryOptions} />
      </div> : <button type="button" onClick={onSetUp} className={styles.action}>{empty ? t.adjustFilters : t.setUp}</button>}
      {materialRecovery && <LearningLanguagesHelp language={interfaceLanguage} />}
    </section>
  </div>;
}
