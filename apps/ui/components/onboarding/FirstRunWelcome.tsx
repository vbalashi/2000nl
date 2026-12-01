"use client";

import React, { useId } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { tourCopy } from "@/lib/onboarding/model";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import styles from "./learningLanguageWelcome.module.css";

export function FirstRunWelcome({ language, onContinue }: {
  language: OnboardingLanguage;
  onContinue: () => void;
}) {
  const title = useId();
  const description = useId();
  const copy = tourCopy[language];
  return (
    <DialogSurface className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app"
      lang={language} aria-labelledby={title} aria-describedby={description}
      data-training-hotkeys-suspended="true" onDismiss={() => {}}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h2 id={title}>{copy.welcomeTitle}</h2>
          <p id={description}>{copy.welcomeBody}</p>
        </header>
        <ActionButton variant="primary" onClick={onContinue}>{copy.continue}</ActionButton>
      </div>
    </DialogSurface>
  );
}
