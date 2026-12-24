"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useId } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { LearningLanguagesHelp } from "@/components/practice/material/LearningLanguagesHelp";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { tourCopy } from "@/lib/onboarding/model";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getUiMessages } from "@/lib/uiMessages";
import styles from "./learningLanguageWelcome.module.css";

export function firstRunMaterialState(
  account: { status: "loading" | "ready" | "error"; catalog: { code: string; hasTrainingEligibleLists: boolean }[] } | null,
  code: string,
) {
  if (!account || account.status === "error") return "error";
  if (account.status === "loading") return "loading";
  return account.catalog.some(item => item.code === code && item.hasTrainingEligibleLists) ? "available" : "empty";
}

export function FirstRunWelcome({ language, material, onContinue, onManageLanguages, onRetry }: {
  language: OnboardingLanguage;
  material: ReturnType<typeof firstRunMaterialState>;
  onContinue: (destination: "training" | "library") => void;
  onManageLanguages: () => void;
  onRetry: () => void;
}) {
  const title = useId();
  const description = useId();
  const copy = tourCopy[language];
  const messages = getUiMessages(language);
  return (
    <DialogSurface backLayer={false} closedby="none" className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app"
      lang={language} aria-labelledby={title} aria-describedby={description}
      data-training-hotkeys-suspended="true" onDismiss={() => {}}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h2 id={title}>{copy.welcomeTitle}</h2>
          <p id={description} aria-live="polite">{material === "loading" ? <ReadPlaceholder label={messages.materialPreferences.loading} multiline/> :
            material === "error" ? messages.materialPreferences.loadError :
            material === "empty" ? copy.noStarterBody : copy.welcomeBody}</p>
        </header>
        {material === "error" ? (
          <ActionButton variant="primary" onClick={onRetry}>{messages.materialPreferences.retry}</ActionButton>
        ) : (
          <ActionButton variant="primary" disabled={material === "loading"}
            onClick={() => onContinue(material === "empty" ? "library" : "training")}>
            {material === "empty" ? messages.navigation.library : copy.continue}
          </ActionButton>
        )}
        {material === "empty" && <ActionButton onClick={onManageLanguages}>{messages.settings.learningLanguages}</ActionButton>}
        {material === "empty" && <LearningLanguagesHelp language={language} />}
      </div>
    </DialogSurface>
  );
}
