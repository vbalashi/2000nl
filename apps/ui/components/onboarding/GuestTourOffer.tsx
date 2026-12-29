"use client";

import React, { useId } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { defaultInterfaceLanguage, interfaceDirection, matchInterfaceLanguage } from "@/lib/i18n/registry";
import styles from "./learningLanguageWelcome.module.css";

type GuestTourOfferProps = {
  language: string;
  onStart: () => void;
  onContinue: () => void;
};

export function GuestTourOffer({ language, onStart, onContinue }: GuestTourOfferProps) {
  const title = useId();
  const description = useId();
  const locale = matchInterfaceLanguage(language) ?? defaultInterfaceLanguage;
  const { tour, ui } = getInterfaceCatalog(locale);
  return (
    <DialogSurface className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app"
      data-testid="guest-tour-offer" data-training-hotkeys-suspended="true"
      lang={locale} dir={interfaceDirection(locale)} aria-labelledby={title} aria-describedby={description}
      onDismiss={onContinue}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h2 id={title}>{tour.guestOfferTitle}</h2>
          <p id={description}>{tour.guestOfferBody}</p>
        </header>
        <ActionButton variant="primary" onClick={onStart}>{tour.guestOfferStart}</ActionButton>
        <ActionButton onClick={onContinue}>{ui.trainingOverview.continue}</ActionButton>
      </div>
    </DialogSurface>
  );
}
