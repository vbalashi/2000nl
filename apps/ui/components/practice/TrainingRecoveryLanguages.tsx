"use client";

import React, { useState } from "react";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { TrainingSetupOption } from "@/lib/training/setups/availability";
import { ActionButton } from "./ui/ActionButton";
import { ActionMenu } from "./ui/ActionMenu";

export type TrainingRecoveryOptions = {
  languages: TrainingSetupOption[];
  onChoose: (code: string) => void;
};

export function TrainingRecoveryLanguages({ language, options }: {
  language: OnboardingLanguage;
  options?: TrainingRecoveryOptions;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  if (!options?.languages.length) return null;
  const label = getUiMessages(language).builderScope.chooseLanguage;
  return <>
    <ActionButton aria-haspopup="menu" aria-expanded={Boolean(anchor)}
      onClick={event => setAnchor(anchor ? undefined : event.currentTarget)}>{label}</ActionButton>
    {anchor && <ActionMenu anchor={anchor} title={label} language={language} onClose={() => setAnchor(undefined)}
      items={options.languages.map(item => ({
        id: item.value, label: item.label,
        onSelect: () => { setAnchor(undefined); options.onChoose(item.value); },
      }))} />}
  </>;
}
