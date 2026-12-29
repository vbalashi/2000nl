"use client";
import { useContext, useEffect, useState } from "react";
import { detectOnboardingLanguage, getStoredOnboardingLanguage, INTERFACE_LANGUAGE_EVENT } from "@/lib/onboardingI18n";
import { ensureInterfaceLanguage, initializeInterfaceSnapshot } from "./clientSnapshot";
import { defaultInterfaceLanguage, isInterfaceLanguage, type InterfaceLanguage } from "./registry";

import { GuestInterfaceLanguage } from "./guestInterfaceContext";

/** For app-level surfaces outside the account controller (offline banner, legacy controls). */
export function useInterfaceLanguage(): InterfaceLanguage {
  const guestLanguage = useContext(GuestInterfaceLanguage);
  const language = useResolvedInterfaceLanguage(guestLanguage === null ? "saved" : "inherited");
  return guestLanguage ?? language ?? defaultInterfaceLanguage;
}

export function useResolvedInterfaceLanguage(source: "saved" | "device" | "inherited"): InterfaceLanguage | null {
  const [language, setLanguage] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    if (source === "inherited") return;
    let version = 0;
    const choose = async (explicit?: unknown) => {
      const current = ++version;
      await initializeInterfaceSnapshot();
      const saved = source === "saved"
        ? isInterfaceLanguage(explicit) ? explicit : getStoredOnboardingLanguage()
        : null;
      const code = saved ?? detectOnboardingLanguage();
      await ensureInterfaceLanguage(code);
      if (current === version) setLanguage(code);
    };
    const read = () => { void choose(); };
    const change = (event: Event) => { void choose((event as CustomEvent).detail); };
    read();
    window.addEventListener("languagechange", read);
    if (source === "saved") {
      window.addEventListener(INTERFACE_LANGUAGE_EVENT, change);
      window.addEventListener("storage", read);
    }
    return () => {
      ++version;
      window.removeEventListener("languagechange", read);
      if (source === "saved") {
        window.removeEventListener(INTERFACE_LANGUAGE_EVENT, change);
        window.removeEventListener("storage", read);
      }
    };
  }, [source]);
  return language;
}
