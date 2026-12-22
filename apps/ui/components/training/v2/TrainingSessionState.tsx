"use client";
import React from "react";
import { FailureIcon } from "@/components/system/FailureIcon";
import { TranslationPlaceholder } from "@/components/practice/article/TranslationFeedback";
import { LoadingIndicator } from "@/components/system/LoadingIndicator";
import approved from "../approvedTrainingCard.module.css";

type LoadingClock = { startedAt: number; shown: boolean };
const TrainingLoadingClockContext = React.createContext<React.MutableRefObject<LoadingClock | null> | null>(null);

export function TrainingLoadingClockProvider({ children }: { children: React.ReactNode }) {
  const clock = React.useRef<LoadingClock | null>(null);
  return <TrainingLoadingClockContext.Provider value={clock}>{children}</TrainingLoadingClockContext.Provider>;
}

export function useTrainingCardLoadingDelay(loading: boolean) {
  const localClock = React.useRef<LoadingClock | null>(null);
  const clock = React.useContext(TrainingLoadingClockContext) ?? localClock;
  const [visible, setVisible] = React.useState(false);
  const [continuing, setContinuing] = React.useState(() => clock.current?.shown === true);
  React.useEffect(() => {
    setVisible(false);
    if (!loading) {
      clock.current = null;
      setContinuing(false);
      return;
    }
    setContinuing(clock.current?.shown === true);
    const waiting = clock.current ??= { startedAt: Date.now(), shown: false };
    const remaining = Math.max(0, 500 - (Date.now() - waiting.startedAt));
    const show = () => {
      waiting.shown = true;
      setVisible(true);
    };
    if (remaining === 0) {
      show();
      return;
    }
    const timer = window.setTimeout(show, remaining);
    return () => window.clearTimeout(timer);
  }, [clock, loading]);
  return { visible: loading && (visible || clock.current?.shown === true), continuing };
}

export function TrainingCardLoadingState({ title, loading = true }: { title: string; loading?: boolean }) {
  const { visible, continuing } = useTrainingCardLoadingDelay(loading);
  return visible ? <TrainingSessionState loading continuingLoading={continuing} title={title} /> : null;
}

/** State presentation only; session termination and navigation stay with the owner. */
export function TrainingSessionState({
  title,
  detail,
  translationPending = false,
  loading = translationPending,
  continuingLoading = false,
  action,
  secondaryAction,
  tertiaryAction,
  announcement = "status",
  heading = !loading,
  failure = false,
}: {
  title: string;
  detail?: string;
  loading?: boolean;
  translationPending?: boolean;
  continuingLoading?: boolean;
  action?: { label: string; onClick: () => void; disabled?: boolean };
  secondaryAction?: { label: string; onClick: () => void; disabled?: boolean };
  tertiaryAction?: { label: string; onClick: () => void; disabled?: boolean };
  announcement?: "status" | "alert";
  heading?: boolean;
  failure?: boolean;
}) {
  return (
    <section className={approved.state} data-testid="training-session-state" data-state={loading ? "loading" : "terminal"} data-loading-continuation={continuingLoading || undefined} aria-busy={loading || undefined}>
      <div className={approved.stateReading} role="region" aria-label={title} tabIndex={0}>
        <div className={`${approved.stateContent} ${translationPending ? "w-full max-w-md" : ""} ${failure ? approved.failureContent : ""}`} role={announcement}>
          {translationPending ? <TranslationPlaceholder multiline/> : loading ? <LoadingIndicator /> : failure ? <FailureIcon className={approved.failureIcon} /> : null}
          {loading ? <span className="sr-only">{title}</span> : heading ? <h1>{title}</h1> : <p>{title}</p>}
          {detail ? <p>{detail}</p> : null}
        </div>
      </div>
      {action || secondaryAction || tertiaryAction ? <footer className={`${approved.stateActions} ${failure ? approved.failureActions : ""}`}>
        {action ? <button type="button" className={approved.primary} disabled={action.disabled} onClick={action.onClick}>{action.label}</button> : null}
        {secondaryAction ? <button type="button" className={approved.primary} data-kind="secondary" disabled={secondaryAction.disabled} onClick={secondaryAction.onClick}>{secondaryAction.label}</button> : null}
        {tertiaryAction ? <button type="button" className={approved.primary} data-kind="secondary" disabled={tertiaryAction.disabled} onClick={tertiaryAction.onClick}>{tertiaryAction.label}</button> : null}
      </footer> : null}
    </section>
  );
}
