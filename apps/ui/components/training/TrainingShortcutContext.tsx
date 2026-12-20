"use client";

import React from "react";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { confirmTrainingPress } from "./trainingPress";
import {
  defaultTrainingBindings,
  ignoreTrainingKey,
  readTrainingKey,
  trainingHotkeyIds,
  trainingKeyLabel,
  trainingNativeActivationSelector,
  trainingShortcutCardSelector,
  type TrainingBindings,
  type TrainingHotkeyId,
} from "./trainingHotkeys";
import styles from "./trainingShortcuts.module.css";
import type { TrainingShortcutPreferences } from "@/lib/preferences/useTrainingShortcutPreferences";

export const TrainingShortcutContext = React.createContext<{
  bindings: TrainingBindings;
  showBadges: boolean;
  enabled: boolean;
  account?: TrainingShortcutPreferences;
}>({ bindings: defaultTrainingBindings, showBadges: false, enabled: true });

type Handlers = Partial<Record<TrainingHotkeyId, () => void>>;

export function useTrainingCardShortcuts(
  root: React.RefObject<HTMLElement>,
  handlers: Handlers,
) {
  const { preferences, loadStatus } = useTrainingInteractions();
  const motion = loadStatus === "ready" && preferences.animation;
  const { bindings, enabled } = React.useContext(TrainingShortcutContext);
  React.useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(event: KeyboardEvent) {
      const card = root.current;
      if (!card || card.closest('[aria-hidden="true"], [inert], [data-authority-refreshing="true"]') || ignoreTrainingKey(event)) return;
      const target = event.target instanceof Element ? event.target : null;
      const focusedCard = target?.closest(trainingShortcutCardSelector);
      if (focusedCard ? focusedCard !== card : document.querySelectorAll(trainingShortcutCardSelector).length !== 1) return;
      const nativeControl = target?.closest(trainingNativeActivationSelector);
      const nativeSpace = event.key === " " && Boolean(nativeControl);
      if (event.repeat && nativeSpace && focusedCard) {
        event.preventDefault();
        return;
      }
      const key = readTrainingKey(event);
      if (!key) return;
      const action = trainingHotkeyIds.find(id => handlers[id] && bindings[id].includes(key));
      // Enter keeps its native behavior on controls other than the Learn button.
      if (key === "Enter" && nativeControl &&
          (action !== "learn" || !nativeControl.matches("[data-training-learn-action]"))) return;
      const handler = action && handlers[action];
      if (!handler) {
        // A reveal key remains safe when the primary answer button has focus.
        if (key === "Space" && bindings.answer.includes(key) && focusedCard &&
            target?.closest("button[data-rating], button[data-training-answer-action]")) {
          event.preventDefault();
        }
        return;
      }
      if (nativeSpace && !focusedCard) return;
      event.preventDefault();
      if (event.repeat) return;
      if (motion) {
        const button = card.querySelector<HTMLButtonElement>(`button[data-training-press="${action}"]:not(:disabled)`);
        confirmTrainingPress(button, "keyboard");
      }
      handler();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [root, bindings, enabled, handlers, motion]);

  return {
    "data-training-motion": motion,
    onClickCapture(event: React.MouseEvent<HTMLElement>) {
      if (!motion) return;
      const button = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>("button[data-training-press]")
        : null;
      if (button && event.currentTarget.contains(button)) confirmTrainingPress(button, "click");
    },
  };
}

export function useTrainingShortcut(action?: TrainingHotkeyId) {
  const { bindings, showBadges } = React.useContext(TrainingShortcutContext);
  const keys = action ? bindings[action].filter((key): key is string => key !== null) : [];
  const labels = keys.map(trainingKeyLabel);
  return {
    aria: keys.length ? keys.join(" ") : undefined,
    labels,
    badge: showBadges && labels.length > 0 ? <TrainingShortcutKeys labels={labels} /> : null,
  };
}

export function TrainingShortcutKeys({ labels, tooltip = false }: { labels: string[]; tooltip?: boolean }) {
  if (!labels.length) return null;
  return <span dir="ltr" aria-hidden={tooltip ? undefined : true} className={tooltip ? styles.tooltipKeys : styles.badge}>
    {labels.map((label, index) => <React.Fragment key={label}>
      {index > 0 && " "}<kbd className={styles.keycap}>{label}</kbd>
    </React.Fragment>)}
  </span>;
}

export function TrainingShortcutLabel({ label, badge }: { label: string; badge: React.ReactNode }) {
  return <span className={styles.labeledAction}><span>{label}</span>{badge}</span>;
}
