"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { ChevronDown, Download, X } from "lucide-react";
import { SettingsPanel } from "@/components/practice/settings/SettingsLayout";
import { IconAction } from "@/components/practice/ui/IconAction";
import actions from "@/components/practice/ui/launchAction.module.css";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import s from "./AppInstall.module.css";

type NativePrompt = Event & {
  prompt(): Promise<{ outcome: string } | void>;
  userChoice?: Promise<{ outcome: string }>;
};

const dismissalKey = "2000nl:install-tip-dismissed";

function installationSteps({userAgent, maxTouchPoints}: Navigator) {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
    return "installApple";
  }
  if (/Android/.test(userAgent)) {
    if (/EdgA\//.test(userAgent)) return "installEdge";
    if (/Chrome\//.test(userAgent) && !/SamsungBrowser|OPR\/|; wv\)/.test(userAgent)) return "installChrome";
  }
  return "installOther";
}

const InstallContext = createContext<{
  steps: ReturnType<typeof installationSteps>;
  dismissed: boolean;
  dismiss: () => void;
  install?: () => void;
} | null>(null);

// The install event can arrive while the account and interface are still loading.
// Keep the one-shot event alive across view changes, entirely in this document.
export function AppInstallProvider({children}: {children: React.ReactNode}) {
  const [steps, setSteps] = useState<ReturnType<typeof installationSteps>>();
  const [dismissed, setDismissed] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [offer, setOffer] = useState<NativePrompt>();

  function dismiss() {
    setDismissed(true);
    try { localStorage.setItem(dismissalKey, "1"); } catch { /* Retain the choice for this visit. */ }
  }

  useEffect(() => {
    const mode = window.matchMedia?.("(display-mode: standalone)");
    const syncMode = () => {
      const standalone = mode?.matches || (navigator as Navigator & {standalone?: boolean}).standalone;
      setSteps(standalone ? undefined : installationSteps(navigator));
    };
    syncMode();
    try { setDismissed(localStorage.getItem(dismissalKey) === "1"); } catch { /* Optional preference. */ }
    const available = (event: Event) => {
      if (!("prompt" in event) || typeof event.prompt !== "function") return;
      event.preventDefault();
      setOffer(event as NativePrompt);
    };
    const installed = () => {
      setInstalled(true);
      setOffer(undefined);
      dismiss();
    };
    const syncChoice = (event: StorageEvent) => {
      if (event.key === dismissalKey && event.newValue === "1") setDismissed(true);
    };
    mode?.addEventListener?.("change", syncMode);
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", installed);
    window.addEventListener("storage", syncChoice);
    return () => {
      mode?.removeEventListener?.("change", syncMode);
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", installed);
      window.removeEventListener("storage", syncChoice);
    };
  }, []);

  async function install() {
    if (!offer) return;
    setOffer(undefined);
    try {
      const choice = (await offer.prompt()) ?? await offer.userChoice;
      if (choice?.outcome === "accepted") setInstalled(true);
      if (choice) dismiss();
    } catch { /* The browser can withdraw an offer. Manual steps remain available. */ }
  }

  return <InstallContext.Provider value={!installed && steps
    ? { steps, dismissed, dismiss, install: offer ? install : undefined }
    : null}>{children}</InstallContext.Provider>;
}

export function AppInstall({language, home = false}: {language: OnboardingLanguage; home?: boolean}) {
  const state = useContext(InstallContext);
  if (!state || (home && (state.dismissed || (!state.install && state.steps === "installOther")))) return null;
  const copy = getInterfaceCatalog(language).features.pwa;
  const instructions = <div className={s.instructions}>
    <p>{copy.installDetail}</p>
    {!state.install && <p>{copy[state.steps]}</p>}
  </div>;
  if (!home) return <SettingsPanel title={copy.installTitle}>
    {instructions}
    {state.install && <button type="button" className={actions.secondary} onClick={state.install}>
      <Download size={16} aria-hidden />{copy.installAction}
    </button>}
  </SettingsPanel>;
  return <aside className={s.tip} aria-label={copy.installTitle}>
    {state.install
      ? <button className={s.title} type="button" onClick={state.install}>
          <Download size={17} aria-hidden />{copy.installTitle}
        </button>
      : <details>
          <summary className={s.title}>
            <Download size={17} aria-hidden />{copy.installTitle}<ChevronDown size={16} aria-hidden />
          </summary>
          {instructions}
        </details>}
    <IconAction label={copy.installDismiss} className={s.dismiss} onClick={state.dismiss}>
      <X size={17} aria-hidden />
    </IconAction>
  </aside>;
}
