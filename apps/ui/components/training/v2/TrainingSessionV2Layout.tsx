"use client";

import React from "react";
import styles from "./TrainingSessionLayout.module.css";

export type TrainingSessionLayoutPhase = "loading" | "ready" | "failure";

export type TrainingSessionReadySurface = {
  ref?: React.Ref<HTMLDivElement>;
  className?: string;
  style?: React.CSSProperties;
  onTouchStart?: React.TouchEventHandler<HTMLDivElement>;
  onTouchMove?: React.TouchEventHandler<HTMLDivElement>;
  onTouchEnd?: React.TouchEventHandler<HTMLDivElement>;
  onTouchCancel?: React.TouchEventHandler<HTMLDivElement>;
  feedback?: React.ReactNode;
};

export function resolveTrainingSessionLayoutPhase(
  rendererState: string,
): TrainingSessionLayoutPhase {
  if (rendererState === "loading" || rendererState === "ready") {
    return rendererState;
  }
  return "failure";
}

function stopCardActivation(event: React.SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function stopCardActivationKey(event: React.KeyboardEvent) {
  if (event.key === " " || event.key === "Enter") stopCardActivation(event);
}

export function TrainingSessionV2Layout({
  phase,
  contentOnly = false,
  chrome,
  footer,
  notice,
  readySurface,
  authorityRefreshing = false,
  animateContentArrival = false,
  approvedPresentation = false,
  children,
}: {
  phase: TrainingSessionLayoutPhase;
  contentOnly?: boolean;
  chrome: React.ReactNode;
  footer: React.ReactNode;
  notice?: React.ReactNode;
  readySurface?: TrainingSessionReadySurface;
  authorityRefreshing?: boolean;
  animateContentArrival?: boolean;
  approvedPresentation?: boolean;
  children: React.ReactNode;
}) {
  const showFooter = phase !== "failure" && !approvedPresentation;
  const interaction = phase === "ready" ? readySurface : undefined;
  // Ready cards own their question animation. Fading the wrapper multiplies it
  // and dims the card background and controls, even with card animation off.
  const surfaceClass = phase === "loading" ? styles.loadingSurface
    : phase === "failure" && animateContentArrival ? styles.contentArrival : "";
  const body = (
      <div data-training-session-body="" data-training-session-main={contentOnly || undefined} data-training-session-phase={phase} data-authority-refreshing={authorityRefreshing || undefined}
        className="flex min-h-0 flex-1 flex-col">
          <div
            data-testid="training-card-scroll-region"
            className="flex min-h-0 flex-1 flex-col overflow-clip px-0"
          >
            {notice}
            <div
              data-testid="training-card-frame"
              aria-disabled={authorityRefreshing || undefined}
              onClickCapture={authorityRefreshing ? stopCardActivation : undefined}
              onKeyDownCapture={authorityRefreshing ? stopCardActivationKey : undefined}
              onTouchStartCapture={authorityRefreshing ? event => event.stopPropagation() : undefined}
              onTouchMoveCapture={authorityRefreshing ? event => event.stopPropagation() : undefined}
              onTouchEndCapture={authorityRefreshing ? event => event.stopPropagation() : undefined}
              className="relative mx-auto min-h-0 w-full flex-1 overflow-hidden transition-[height] duration-200"
            >
              <div
                ref={interaction?.ref}
                data-testid="training-card-swipe-wrapper"
                className={`relative h-full min-h-0 overflow-hidden ${interaction?.className ?? ""} ${surfaceClass}`}
                style={interaction?.style}
                onTouchStart={interaction?.onTouchStart}
                onTouchMove={interaction?.onTouchMove}
                onTouchEnd={interaction?.onTouchEnd}
                onTouchCancel={interaction?.onTouchCancel}
              >
                {interaction?.feedback}
                {children}
              </div>
            </div>
          </div>
      </div>
  );
  if (contentOnly) return body;
  return <>
    <div data-training-session-main data-training-session-phase={phase}
      data-authority-refreshing={authorityRefreshing || undefined}
      className={`${styles.main} ${approvedPresentation ? styles.mainApproved : ""}`}>
      <section className={styles.stack}>{chrome}{body}</section>
    </div>
    {showFooter ? footer : null}
  </>;

}
