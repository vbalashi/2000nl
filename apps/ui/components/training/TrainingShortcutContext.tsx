"use client";

import React from "react";
import {
  defaultTrainingBindings,
  ignoreTrainingKey,
  parseTrainingBindings,
  readTrainingKey,
  trainingHotkeyIds,
  trainingKeyLabel,
  trainingShortcutCardSelector,
  usesNativeSpaceActivation,
  type TrainingBindings,
  type TrainingHotkeyId,
} from "./trainingHotkeys";
import styles from "./trainingShortcuts.module.css";

export const TrainingShortcutContext = React.createContext<{
  bindings: TrainingBindings;
  showBadges: boolean;
  enabled: boolean;
  openOverview?: () => void;
  save?: (bindings: TrainingBindings) => void;
}>({ bindings: defaultTrainingBindings, showBadges: false, enabled: true });

export function useTrainingShortcutPreferences(userId: string) {
  const storageKey = `2000nl:training-shortcuts:v1:${userId}`;
  const [saved, setSaved] = React.useState<{ storageKey: string; bindings: TrainingBindings }>();
  React.useEffect(() => {
    const load = (value: string | null) => setSaved({ storageKey, bindings: parseTrainingBindings(value) });
    try {
      load(localStorage.getItem(storageKey));
    } catch {
      load(null);
    }
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) load(event.newValue);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  const save = (bindings: TrainingBindings) => {
    setSaved({ storageKey, bindings });
    try {
      localStorage.setItem(storageKey, JSON.stringify(bindings));
    } catch {
      // The current page can still use the bindings when storage is unavailable.
    }
  };
  return [saved?.storageKey === storageKey ? saved.bindings : defaultTrainingBindings, save] as const;
}

type Handlers = Partial<Record<TrainingHotkeyId, () => void>>;

export function useTrainingCardShortcuts(
  root: React.RefObject<HTMLElement>,
  handlers: Handlers,
  hideAnswer?: () => void,
) {
  const { bindings, enabled } = React.useContext(TrainingShortcutContext);
  React.useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(event: KeyboardEvent) {
      const card = root.current;
      if (!card || card.closest('[aria-hidden="true"], [inert]') || ignoreTrainingKey(event)) return;
      const target = event.target instanceof Element ? event.target : null;
      const focusedCard = target?.closest(trainingShortcutCardSelector);
      if (focusedCard ? focusedCard !== card : document.querySelectorAll(trainingShortcutCardSelector).length !== 1) return;
      const nativeSpace = usesNativeSpaceActivation(event);
      if (event.repeat && nativeSpace && focusedCard) {
        event.preventDefault();
        return;
      }
      const key = readTrainingKey(event);
      if (!key) return;
      const action = trainingHotkeyIds.find(id => handlers[id] && bindings[id].includes(key));
      const handler = action ? handlers[action]
        : key === "Space" && focusedCard && !nativeSpace && bindings.answer.includes(key) ? hideAnswer
        : undefined;
      if (!handler) return;
      // Keep the focused control's native Space activation when revealing.
      if (nativeSpace && (!focusedCard || action === "answer")) return;
      event.preventDefault();
      if (!event.repeat) handler();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [root, bindings, enabled, handlers, hideAnswer]);
}

export function useTrainingShortcut(action?: TrainingHotkeyId) {
  const { bindings, showBadges } = React.useContext(TrainingShortcutContext);
  const keys = action ? bindings[action].filter((key): key is string => key !== null) : [];
  return {
    aria: keys.length ? keys.join(" ") : undefined,
    badge: showBadges && keys.length > 0
      ? <kbd dir="ltr" aria-hidden="true" className={styles.badge}>{keys.map(trainingKeyLabel).join(" / ")}</kbd>
      : null,
  };
}
