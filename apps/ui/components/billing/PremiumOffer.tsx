"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, X } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { SandboxPlanCheckout, type SandboxCheckoutClient } from "@/components/billing/SandboxPlanCheckout";
import { fetchBillingMode, type BillingMode } from "@/lib/billing/fetchBillingMode";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import s from "./premiumOffer.module.css";

type Entry = { entry: "legacy" } | { entry: "onboarding" | "settings" | "assistant" | "dictation" | "personalMeanings" | "training"; onDismiss: () => void };

export function PremiumOffer({ language, checkoutClient, checkoutMode, previewColourMode, ...entry }: { language: string; checkoutClient?: SandboxCheckoutClient; checkoutMode?: BillingMode; previewColourMode?: "light" | "dark" } & Entry) {
  const catalog = getInterfaceCatalog(language);
  const copy = catalog.ui.settings.premiumOffer;
  const benefits = [copy.benefitAssistant, copy.benefitTranslations, copy.benefitMeanings, copy.benefitDevices, copy.benefitFuture];
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const inApp = entry.entry !== "legacy";
  const [dismissLocked, setDismissLocked] = useState(false);
  const [detectedMode, setDetectedMode] = useState<BillingMode | null>(checkoutMode ?? (checkoutClient ? "sandbox" : null));
  useEffect(() => {
    if (checkoutMode || checkoutClient) return;
    const controller = new AbortController();
    void fetchBillingMode(controller.signal).then(mode => {
      if (!controller.signal.aborted) setDetectedMode(mode ?? "sandbox");
    }).catch(() => { if (!controller.signal.aborted) setDetectedMode("sandbox"); });
    return () => controller.abort();
  }, [checkoutMode, checkoutClient]);
  const dismissLock = useRef(false);
  const reportDismissLock = useCallback((locked: boolean) => {
    dismissLock.current = locked;
    setDismissLocked(locked);
  }, []);
  const dismiss = () => {
    if (inApp && !dismissLock.current) entry.onDismiss();
  };
  useBackLayer(inApp, dismiss);
  const canClose = entry.entry === "settings" || entry.entry === "assistant" || entry.entry === "dictation" || entry.entry === "personalMeanings" || entry.entry === "training";

  useEffect(() => {
    if (inApp) title.current?.focus({ preventScroll: true });
  }, [inApp]);

  const Root = inApp ? "section" : "main";
  return (
    <Root className={`${theme.theme} ${s.screen}`} data-colour-mode={previewColourMode ?? "app"} lang={language}
      data-entry={entry.entry} data-overlay={inApp || undefined} data-contained={canClose || undefined}
      data-training-hotkeys-suspended={inApp || undefined}
      role={inApp ? "dialog" : undefined} aria-modal={inApp || undefined} aria-labelledby={titleId}
      onKeyDown={event => {
        if (canClose && event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          dismiss();
        }
      }}>
      <div className={s.surface}>
        <header className={s.header}>
          <BrandLogo as="span" className={s.brand} accentClassName={s.brandAccent} />
          {entry.entry === "legacy" && <Link href="/" className={s.close} aria-disabled={dismissLocked} tabIndex={dismissLocked ? -1 : undefined}
            onClick={event => { if (dismissLock.current) event.preventDefault(); }}><X size={17} aria-hidden="true" />{catalog.common.close}</Link>}
          {canClose && <button type="button" className={s.close} onClick={dismiss} disabled={dismissLocked}><X size={17} aria-hidden="true" />{catalog.common.close}</button>}
        </header>
        <div className={s.content}>
          <div className={s.story}>
            {(entry.entry === "assistant" || entry.entry === "dictation") && <div className={s.context}>
              <p>{entry.entry === "dictation" ? copy.dictationPremium : copy.assistantPremium}</p>
              <p>{copy.freeAllowanceExhausted}</p>
            </div>}
            {entry.entry === "personalMeanings" && <p className={s.tagline}>{copy.personalMeaningsPremium}</p>}
            <p className={s.tagline}>{copy.dictionaryGrows}</p>
            <p className={s.word} lang="nl">{copy.exampleWord}</p>
            <p className={s.meaning}>{copy.exampleMeaning}</p>
            <h1 id={titleId} ref={title} tabIndex={inApp ? -1 : undefined}>{copy.title}</h1>
            <div className={s.benefits}>
              <h2>{copy.benefitsTitle}</h2>
              <ul>
                {benefits.map(label => (
                  <li key={label}><Check size={15} aria-hidden="true" /><span>{label}</span></li>
                ))}
              </ul>
            </div>
          </div>
          <div className={s.purchase}>
            {detectedMode && <SandboxPlanCheckout language={language} client={checkoutClient} mode={checkoutMode ?? detectedMode} onDismissLockChange={reportDismissLock}
              onContinueTraining={entry.entry === "onboarding" ? dismiss : undefined} freeAction={entry.entry === "onboarding" && (
              <div className={s.freeDock}>
                <button type="button" className={s.continueFree} onClick={dismiss} disabled={dismissLocked}>
                  {copy.continueFree}<ArrowRight size={17} aria-hidden="true" />
                </button>
              </div>
            )} />}
          </div>
        </div>
        <footer className={s.legal}><LegalLinks /></footer>
      </div>
    </Root>
  );
}
