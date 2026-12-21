import { ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EventData } from "react-joyride";
import { STATUS } from "react-joyride";
import {
  isOnboardingLanguage,
  setOnboardingLanguage,
  type OnboardingLanguage,
} from "@/lib/onboardingI18n";
import { saveOnboardingPreferences, type UserPreferences } from "./preferencesService";

export function useTrainingOnboarding(params: {
  userId?: string;
  interfaceLanguage: OnboardingLanguage;
  preferences: UserPreferences["preferences"];
  languageInitializationReady?: boolean;
}) {
  const { userId, interfaceLanguage, preferences, languageInitializationReady = true } = params;
  const [runTour, setRunTour] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [showLanguageSelection, setShowLanguageSelection] = useState(false);
  const [onboardingLang, setOnboardingLang] = useState<OnboardingLanguage>(interfaceLanguage);
  const [onboardingCompleted, setOnboardingCompleted] = useState(Boolean(preferences.onboardingCompleted));
  const [languageSaving, setLanguageSaving] = useState(false);
  const [failedLanguage, setFailedLanguage] = useState<{ lang: string; detected: boolean; startTour: boolean }>();
  const initializedUserRef = useRef<string>();
  const languageRequest = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const setOnboardingLanguageChoice = useCallback((lang: OnboardingLanguage) => {
    setOnboardingLang(lang);
    setOnboardingLanguage(lang);
  }, []);

  const persistLanguage = useCallback(async (lang: OnboardingLanguage, detected = false, startTour = false) => {
    const request = ++languageRequest.current;
    setLanguageSaving(true);
    setFailedLanguage(undefined);
    try {
      await ensureInterfaceLanguage(lang);
      if (!mounted.current || request !== languageRequest.current) return false;
      const saved = userId ? await saveOnboardingPreferences(userId, { language: lang, detected }) : lang;
      if (!mounted.current || request !== languageRequest.current) return false;
      const effective = isOnboardingLanguage(saved) ? saved : lang;
      if (effective !== lang) {
        await ensureInterfaceLanguage(effective);
        if (!mounted.current || request !== languageRequest.current) return false;
      }
      setOnboardingLanguageChoice(effective);
      if (startTour) {
        setShowLanguageSelection(false);
        setRunTour(true);
      }
      return true;
    } catch {
      if (mounted.current && request === languageRequest.current) setFailedLanguage({ lang, detected, startTour });
      return false;
    } finally {
      if (mounted.current && request === languageRequest.current) setLanguageSaving(false);
    }
  }, [setOnboardingLanguageChoice, userId]);

  useEffect(() => {
    if (!userId || initializedUserRef.current === userId) return;
    // Wait for the signup offer before choosing a system default, but show an
    // existing saved language immediately even when configuration is delayed.
    if (!languageInitializationReady && !isOnboardingLanguage(preferences.onboardingLanguage)) return;
    initializedUserRef.current = userId;
    if (isOnboardingLanguage(preferences.onboardingLanguage)) {
      setOnboardingLanguageChoice(preferences.onboardingLanguage);
    } else {
      setOnboardingLanguageChoice(interfaceLanguage);
      void persistLanguage(interfaceLanguage, true);
    }
  }, [interfaceLanguage, languageInitializationReady, persistLanguage, preferences.onboardingLanguage, setOnboardingLanguageChoice, userId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateDarkMode = () => setIsDarkMode(document.documentElement.classList.contains("dark"));
    updateDarkMode();
    const observer = new MutationObserver(updateDarkMode);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  const saveOnboardingLanguageChoice = async (lang: OnboardingLanguage) => { await persistLanguage(lang); };
  const retryLanguageSave = failedLanguage
    ? () => { void persistLanguage(failedLanguage.lang, failedLanguage.detected, failedLanguage.startTour); } : undefined;
  const handleLanguageSelect = async (lang: OnboardingLanguage) => {
    await persistLanguage(lang, false, true);
  };
  const startOnboarding = async () => {
    if (userId) await saveOnboardingPreferences(userId, { completed: false });
    setOnboardingCompleted(false);
    setRunTour(true);
  };
  const completeOnboarding = async () => {
    if (userId) await saveOnboardingPreferences(userId, { completed: true });
    setOnboardingCompleted(true);
    setRunTour(false);
  };
  const handleJoyrideCallback = async (data: EventData) => {
    if (data.status === STATUS.FINISHED) await completeOnboarding();
    else if (data.status === STATUS.SKIPPED) setRunTour(false);
  };

  return {
    completeOnboarding, markOnboardingCompleted: () => setOnboardingCompleted(true), handleJoyrideCallback, handleLanguageSelect, isDarkMode,
    languageSaving, retryLanguageSave, onboardingCompleted, onboardingLang, runTour,
    saveOnboardingLanguageChoice, setOnboardingLanguageChoice, setShowLanguageSelection,
    showLanguageSelection, startOnboarding,
  };
}
