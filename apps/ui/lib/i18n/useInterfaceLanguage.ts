"use client";
import {ensureInterfaceLanguage, initializeInterfaceSnapshot} from "./clientSnapshot";
import { useEffect, useState } from "react";
import { detectOnboardingLanguage, getStoredOnboardingLanguage, INTERFACE_LANGUAGE_EVENT } from "@/lib/onboardingI18n";
import { defaultInterfaceLanguage, isInterfaceLanguage, type InterfaceLanguage } from "./registry";

/** For app-level surfaces outside the account controller (offline banner, legacy controls). */
export function useInterfaceLanguage(): InterfaceLanguage {
  const [language, setLanguage] = useState(defaultInterfaceLanguage);
  useEffect(() => {
    let version = 0;
    const choose = async (explicit?: unknown) => {
      const current = ++version;
      await initializeInterfaceSnapshot();
      const code = isInterfaceLanguage(explicit) ? explicit : getStoredOnboardingLanguage() ?? detectOnboardingLanguage();
      await ensureInterfaceLanguage(code);
      if (current === version) setLanguage(code);
    };
    const read = () => { void choose(); };
    const change = (event: Event) => { void choose((event as CustomEvent).detail); };
    read();
    window.addEventListener(INTERFACE_LANGUAGE_EVENT, change);
    window.addEventListener("storage", read);
    return () => {
      ++version;
      window.removeEventListener(INTERFACE_LANGUAGE_EVENT, change);
      window.removeEventListener("storage", read);
    };
  }, []);
  return language;
}
