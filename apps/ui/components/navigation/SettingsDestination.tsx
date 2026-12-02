"use client";

import React from "react";
import { ApprovedSettingsDestination } from "./ApprovedSettingsDestination";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { ThemePreference } from "@/lib/training/useTrainingPreferences";

export type SettingsDestinationProps = {
  onboarding?: { title: string; content: React.ReactNode };
  initialSection?: "languages" | "appearance" | "onboarding" | "billing";
  onSectionChange?: (section: string) => void;
  onExit: () => void;
  premiumOfferOpen?: boolean;
  onExplorePremium?: (opener: HTMLButtonElement) => void;
  open: boolean;
  interfaceLanguage: OnboardingLanguage;
  themePreference: ThemePreference;
  translationLanguage: string | null;
  secondaryTranslationLanguage?: string | null;
  onSecondaryTranslationLanguageChange?: (language: string | null) => void;
  onThemeChange: (theme: ThemePreference) => void;
  languageSaving?: boolean;
  retryLanguageSave?: () => void;
  onInterfaceLanguageChange: (
    language: OnboardingLanguage,
  ) => void | Promise<void>;
  onTranslationLanguageChange: (language: string | null) => void;
  userEmail: string;
  userId?: string;
  feedbackOrigin?: string;
  feedbackDraft?: { userId: string; text: string; section: "feedback" };
  onCancelFeedback?: () => void;
  onSignOut: () => void | Promise<void>;
};

export function SettingsDestination(props: SettingsDestinationProps) {
  return <ApprovedSettingsDestination {...props} />;
}
