"use client";

import React, { useState, type MouseEvent } from "react";
import { AllowanceNotice } from "@/components/practice/ui/AllowanceNotice";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { formatRichMessage } from "@/lib/i18n/richMessage";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { formatUiCount } from "@/lib/uiMessages";
import s from "./approvedTrainingBuilder.module.css";

export function FreeTrainingNotice({ count, language, onExplorePremium }: {
  count: number;
  language: OnboardingLanguage;
  onExplorePremium?: (opener: HTMLButtonElement) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || count === 0) return null;

  const catalog = getInterfaceCatalog(language);
  const copy = catalog.features.sourcePicker;
  const { freeName, premiumName } = catalog.ui.settings.premiumOffer;
  const meanings = formatUiCount(language, count, catalog.ui.librarySearch, "meaningCount");
  const open = (event: MouseEvent<HTMLButtonElement>) => onExplorePremium?.(event.currentTarget);

  return (
    <AllowanceNotice
      className={s.freeTrainingNotice}
      dismissLabel={catalog.senseCard.dismiss}
      onDismiss={() => setDismissed(true)}
      action={onExplorePremium && (
        <button className={s.freeTrainingUpgrade} type="button" onClick={open}>
          {formatRichMessage(copy.freeTrainingPremium, { premium: <strong>{premiumName}</strong> })}
        </button>
      )}
    >
      <p className={s.freeTrainingSkipped}>
        {formatRichMessage(copy.freeCollectionExcluded, { meanings: <strong>{meanings}</strong> })}
      </p>
      <p className={s.freeTrainingDetails}>
        {formatRichMessage(copy.freeTrainingMaterial, { free: <strong>{freeName}</strong> })}
      </p>
    </AllowanceNotice>
  );
}
