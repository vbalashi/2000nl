"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { localizedSection } from "@/lib/i18n/catalog";

import React from "react";
import { AssistantLauncher } from "@/components/navigation/AppUtilityNav";
import { History, X } from "lucide-react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { CardFilter, TrainingMode } from "@/lib/types";
import { trainingSessionLabel } from "./trainingSessionLabels";
import type { TrainingSessionPresentationSnapshot } from "./useTrainingSessionPresentation";
import styles from "./TrainingSessionLayout.module.css";
import { TrainingSessionProgress } from "./TrainingSessionProgress";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";

const copy = localizedSection("sessionChrome") satisfies Record<OnboardingLanguage, { close: string; history: string }>;

export type TrainingSessionChromeProps = {
  interfaceLanguage: OnboardingLanguage;
  scenario: string;
  mode: TrainingMode;
  cardFilter: CardFilter;
  presentation: TrainingSessionPresentationSnapshot;
  sessionName?: string;
  unlimited?: boolean;
  onHistory?: () => void;
  historyButtonRef?: React.Ref<HTMLButtonElement>;
  onClose: () => void;
  disabled?: boolean;
  approvedPresentation?: boolean;
};

/** The indicator belongs to the session, including loading, recovery and completion. */
export function TrainingSessionChrome({
  interfaceLanguage,
  scenario,
  mode,
  cardFilter,
  presentation,
  sessionName,
  unlimited = false,
  onHistory,
  historyButtonRef,
  onClose,
  disabled = false,
  approvedPresentation = false,
}: TrainingSessionChromeProps) {
  // The session owns one step across card changes, including loading and completion.
  useBackLayer(true, () => {
    if (!disabled) onClose();
  }, -2);
  return (
    <SessionHeader
      interfaceLanguage={interfaceLanguage}
      name={sessionName ?? trainingSessionLabel(interfaceLanguage, scenario, mode, cardFilter)}
      presentation={presentation}
      unlimited={unlimited}
      approvedPresentation={approvedPresentation}
      training={{ onHistory, historyButtonRef }}
      closeLabel={copy[interfaceLanguage].close}
      onClose={onClose}
      disabled={disabled}
    />
  );
}

type SessionHeaderProps = Pick<TrainingSessionChromeProps,
  "interfaceLanguage" | "presentation" | "unlimited" | "approvedPresentation" | "onClose" | "disabled"
> & {
  name: string;
  closeLabel: string;
  training?: Pick<TrainingSessionChromeProps, "onHistory" | "historyButtonRef">;
};

/** Share placement and progress preferences without exposing training actions in a round. */
export function SessionHeader({
  interfaceLanguage, name, presentation, unlimited, approvedPresentation = true,
  training, closeLabel, onClose, disabled,
}: SessionHeaderProps) {
  const { preferences } = useTrainingInteractions();
  const Title = training ? "span" : "h1";
  const showTrack = approvedPresentation && !unlimited && presentation.kind === "planned" &&
    preferences.progressAnimation !== "off";
  const chrome = (
    <section
      data-testid="training-session-chrome"
      data-training-session-header={training && !approvedPresentation ? "" : undefined}
      data-visual-spec={approvedPresentation ? "training-approved-v1" : "training-height-b"}
      className={`${styles.session} ${approvedPresentation ? styles.sessionApproved : ""} font-sense-sans`}
    >
      <Title
        data-testid="training-session-name"
        className={styles.name}
        title={name}
      >
        {name}
      </Title>
      {(!showTrack || preferences.alwaysShowCardCount) && (
        <span data-testid="training-session-position" className={styles.position}>
          {presentation.position}
          {presentation.kind === "planned" ? ` / ${presentation.total}` : null}
        </span>
      )}
      <div className={styles.utilities}>
        {training && <AssistantLauncher immersive language={interfaceLanguage} disabled={disabled} />}
        {training?.onHistory ? (
          <button
            ref={training.historyButtonRef}
            type="button"
            aria-label={copy[interfaceLanguage].history}
            disabled={disabled}
            onClick={training.onHistory}
          >
            <History aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          data-onboarding={training ? "session-close" : undefined}
          aria-label={closeLabel}
          disabled={disabled}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {presentation.kind === "planned" && !approvedPresentation ? (
        <div
          data-testid="training-session-progress-track"
          className={styles.progress}
        >
          <div
            className="transition-[width] motion-reduce:transition-none"
            style={{ width: `${presentation.fraction * 100}%` }}
          />
        </div>
      ) : null}
    </section>
  );
  if (!approvedPresentation) return chrome;
  return (
    <div className={styles.progressHeader} data-training-session-header={training ? "" : undefined}>
      {chrome}
      {showTrack ? (
        <TrainingSessionProgress
          presentation={presentation}
          language={interfaceLanguage}
          variant={preferences.progressAnimation}
        />
      ) : null}
    </div>
  );
}
