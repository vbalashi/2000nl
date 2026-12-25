"use client";

import { useId, type ReactNode } from "react";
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
};

export function DailyExerciseLimit({ userId, ...props }: ResultProps & { userId: string }) {
  const checkoutAvailable = useCheckoutAvailable(userId, true);
  return <DailyExerciseResult {...props} checkoutAvailable={checkoutAvailable} />;
}

export function DailyExerciseResult({
  language, resetsAt, onExit, onUpgrade, children, onSave, completed, checkoutAvailable,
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
    <section aria-labelledby={titleId} className={styles.panel} data-overview={!onExit || undefined}>
      {onExit && <span aria-hidden className={styles.check}><Check size={28} strokeWidth={1.8}/></span>}
      <h2 id={titleId} className={onExit ? undefined : "sr-only"}>{copy.today}</h2>
      <p>{onExit && caption && <span className="block font-medium text-[var(--practice-text)]">{caption}</span>}
        <span className={onExit ? "block mt-2" : "block"}>{training.dailyFreeLimit}</span>
        {date && (nextDay ? copy.nextDay : training.dailyExerciseReset).replace("{time}",date)}
      </p>
      {children}
      {checkoutAvailable && onExit && <p className={styles.benefit}>{training.dailyPremiumBenefit}</p>}
      {checkoutAvailable && <button type="button" className={styles.primary} onClick={event => onUpgrade(event.currentTarget)}>
        {training.dailyExerciseUpgrade}
      </button>}
      {onExit && <button type="button" className={checkoutAvailable ? styles.secondary : styles.primary} onClick={onExit}>
        {training.dailyExerciseBack}
      </button>}
      {onSave && <button type="button" className={styles.secondary} onClick={onSave}>{copy.save}</button>}
    </section>
  );
}
