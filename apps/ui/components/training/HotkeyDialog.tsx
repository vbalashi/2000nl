"use client";

import React from "react";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import practiceTheme from "@/components/practice/ui/practiceTheme.module.css";
import { localizedSection } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import { TrainingShortcutContext } from "./TrainingShortcutContext";
import {
  badgesKey,
  conflictingTrainingBinding,
  defaultTrainingBindings,
  isAssignableTrainingKey,
  overviewKey,
  readTrainingKey,
  trainingHotkeyIds,
  trainingKeyLabel,
  type TrainingHotkeyId,
} from "./trainingHotkeys";
import styles from "./trainingShortcuts.module.css";

const dialogCopy = localizedSection("hotkeyDialog");

function actionLabel(language: OnboardingLanguage, action: TrainingHotkeyId) {
  return action === "audio"
    ? platformV2Message(language, "senseCard.audio.play")
    : getUiMessages(language).trainingHotkeys[action];
}

function ShortcutReference({ language }: { language: OnboardingLanguage }) {
  const ui = getUiMessages(language).trainingHotkeys;
  return (
    <>
      <div className={styles.row}><dt>{ui.overview}</dt><dd><kbd dir="ltr">{overviewKey}</kbd></dd></div>
      <div className={styles.row}><dt>{dialogCopy[language].badges}</dt><dd><kbd dir="ltr">{trainingKeyLabel(badgesKey)}</kbd></dd></div>
    </>
  );
}

export function HotkeyDialog({ interfaceLanguage, onClose }: {
  interfaceLanguage: OnboardingLanguage;
  onClose: () => void;
}) {
  const { bindings } = React.useContext(TrainingShortcutContext);
  const titleId = React.useId();
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const copy = dialogCopy[interfaceLanguage];

  return (
    <DialogSurface
      className={`${practiceTheme.theme} ${styles.dialog}`}
      aria-labelledby={titleId}
      initialFocusRef={closeRef}
      onDismiss={onClose}
    >
      <div className={styles.heading}>
        <h2 id={titleId}>{copy.title}</h2>
        <button ref={closeRef} type="button" className={styles.control} onClick={onClose}>{copy.close}</button>
      </div>
      <dl className={styles.list}>
        {trainingHotkeyIds.map(action => (
          <div className={styles.row} key={action}>
            <dt>{actionLabel(interfaceLanguage, action)}</dt>
            <dd dir="ltr">{bindings[action].filter((key): key is string => key !== null).map(key => (
              <kbd key={key}>{trainingKeyLabel(key)}</kbd>
            ))}{bindings[action].every(key => !key) && "—"}</dd>
          </div>
        ))}
        <ShortcutReference language={interfaceLanguage} />
      </dl>
    </DialogSurface>
  );
}

export function TrainingShortcutSettings({ language }: { language: OnboardingLanguage }) {
  const { bindings, save } = React.useContext(TrainingShortcutContext);
  const [capture, setCapture] = React.useState<{ action: TrainingHotkeyId; slot: number }>();
  const [conflict, setConflict] = React.useState<TrainingHotkeyId>();
  const ui = getUiMessages(language);
  const copy = dialogCopy[language];

  function handleKey(event: React.KeyboardEvent, action: TrainingHotkeyId, slot: number) {
    if (capture?.action !== action || capture.slot !== slot || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      setCapture(undefined);
      setConflict(undefined);
      return;
    }
    const key = readTrainingKey(event.nativeEvent);
    const clear = event.key === "Backspace" || event.key === "Delete";
    if (!clear && (!key || !isAssignableTrainingKey(key))) return;

    const duplicate = !clear && key ? conflictingTrainingBinding(bindings, action, slot, key) : undefined;
    if (duplicate) {
      setConflict(duplicate);
      return;
    }

    const pair = [...bindings[action]] as [string | null, string | null];
    pair[slot] = clear ? null : key;
    save?.({ ...bindings, [action]: pair });
    setCapture(undefined);
    setConflict(undefined);
  }

  return (
    <>
      <p>{ui.settings.shortcutsHint}</p>
      <dl className={styles.list}>
        {trainingHotkeyIds.map(action => {
          const label = actionLabel(language, action);
          return (
            <div className={styles.row} key={action}>
              <dt>{label}</dt>
              <dd>
                {bindings[action].map((key, slot) => {
                  const active = capture?.action === action && capture.slot === slot;
                  const value = active ? "…" : key ? trainingKeyLabel(key) : "—";
                  return (
                    <button
                      key={slot}
                      type="button"
                      dir="ltr"
                      className={styles.control}
                      aria-label={`${label} ${slot + 1} (${value})`}
                      aria-pressed={active}
                      disabled={!save}
                      onClick={event => {
                        event.currentTarget.focus();
                        setCapture(active ? undefined : { action, slot });
                        setConflict(undefined);
                      }}
                      onBlur={() => { setCapture(undefined); setConflict(undefined); }}
                      onKeyDown={event => handleKey(event, action, slot)}
                    >
                      <kbd>{value}</kbd>
                    </button>
                  );
                })}
              </dd>
            </div>
          );
        })}
        <ShortcutReference language={language} />
      </dl>
      <p role="status" className={styles.status}>{capture ? conflict ? formatUiMessage(copy.conflict, { action: actionLabel(language, conflict) }) : copy.capture : ""}</p>
      <button type="button" className={styles.control} disabled={!save} onClick={() => save?.(defaultTrainingBindings)}>
        {copy.restore}
      </button>
    </>
  );
}
