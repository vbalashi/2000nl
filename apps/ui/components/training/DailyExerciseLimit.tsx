"use client";

import { useEffect, useId, useRef, type ReactNode, type Ref } from "react";
import { useJourney } from "@/lib/analytics/JourneyProvider";
import { Check } from "lucide-react";
import { useCheckoutAvailable } from "@/lib/billing/useCheckoutAvailable";
import { formatUiCount } from "@/lib/uiMessages";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import styles from "./DailyExerciseLimit.module.css";

type ResultProps = {
  language: OnboardingLanguage;
  resetsAt?: string;
  onExit?: () => void;
  onUpgrade: (button: HTMLButtonElement) => void;
  children?: ReactNode;
  completed?: number;
  onSave?: () => void;
  panelRef?: Ref<HTMLElement>;
  offerRef?: Ref<HTMLButtonElement>;
};

export function DailyExerciseLimit({ userId, ...props }: ResultProps & { userId: string }) {
  const checkoutAvailable = useCheckoutAvailable(userId, true);
  const journey = useJourney();
  const audience = userId === "visitor" ? "guest" : "account";
  const panel = useRef<HTMLElement>(null);
  const offer = useRef<HTMLButtonElement>(null);
  const seen = useRef({ limit: false, offer: false });
  useEffect(() => {
    if (!journey.enabled) return;
    const visible = new Set<Element>();
    const report = () => {
      if (document.hidden) return;
      if (panel.current && visible.has(panel.current) && !seen.current.limit) {
        seen.current.limit = true;
        journey.report({ event: "daily_limit_viewed", audience });
      }
      if (offer.current && visible.has(offer.current) && !seen.current.offer) {
        seen.current.offer = true;
        journey.report({ event: "premium_offer_viewed", audience });
      }
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      report();
    });
    for (const target of [panel.current, offer.current]) {
      if (!target) continue;
      if (observer) observer.observe(target);
      else if (!target.closest('[hidden], [aria-hidden="true"]')) visible.add(target);
    }
    report();
    document.addEventListener("visibilitychange", report);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", report);
    };
  }, [audience, checkoutAvailable, journey]);

  return <DailyExerciseResult {...props} panelRef={panel} offerRef={offer} checkoutAvailable={checkoutAvailable}
    onUpgrade={button => {
      journey.report({ event: "premium_clicked", audience });
      props.onUpgrade(button);
    }}
    onExit={props.onExit && (() => {
      journey.report({ event: "limit_back", audience });
      props.onExit?.();
    })} />;
}

export function DailyExerciseResult({
  language, resetsAt, onExit, onUpgrade, children, onSave, completed, checkoutAvailable, panelRef, offerRef,
}: ResultProps & { checkoutAvailable: boolean }) {
  const titleId = useId();
  const { trainingSetup: training, guestCollection: copy } = getInterfaceCatalog(language).features;
  const reset = resetsAt && new Date(resetsAt);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate()+1);
  const nextDay = reset && reset.toDateString() === tomorrow.toDateString();
  const date = reset && new Intl.DateTimeFormat(language, {
    dateStyle: nextDay ? undefined : "long", timeStyle: "short",
  }).format(reset);
  const caption = completed !== undefined && completed > 0 && formatUiCount(language,completed,getInterfaceCatalog(language).ui.trainingSession,"completed");
  return (
    <section ref={panelRef} aria-labelledby={titleId} className={styles.panel} data-overview={!onExit || undefined}>
      {onExit && <span aria-hidden className={styles.check}><Check size={28} strokeWidth={1.8}/></span>}
      <h2 id={titleId} className={onExit ? undefined : "sr-only"}>{copy.today}</h2>
      <p>{onExit && caption && <span className="block font-medium text-[var(--practice-text)]">{caption}</span>}
        <span className={onExit ? "block mt-2" : "block"}>{training.dailyFreeLimit}</span>
        {date && (nextDay ? copy.nextDay : training.dailyExerciseReset).replace("{time}",date)}
      </p>
      {children}
      {checkoutAvailable && onExit && <p className={styles.benefit}>{training.dailyPremiumBenefit}</p>}
      {checkoutAvailable && <button ref={offerRef} type="button" className={styles.primary} onClick={event => onUpgrade(event.currentTarget)}>
        {training.dailyExerciseUpgrade}
      </button>}
      {onExit && <button type="button" className={checkoutAvailable ? styles.secondary : styles.primary} onClick={onExit}>
        {training.dailyExerciseBack}
      </button>}
      {onSave && <button type="button" className={styles.secondary} onClick={onSave}>{copy.save}</button>}
    </section>
  );
}
