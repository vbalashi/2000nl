"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";

import React from "react";
import { Keyboard, Languages, Lightbulb, MoreHorizontal, Plus, RotateCcw, Search, Volume2, X, type LucideIcon } from "lucide-react";
import { RatingPreview, type Rating } from "@/components/practice/RatingControls";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { IconAction } from "@/components/practice/ui/IconAction";
import { SettingsRow } from "@/components/practice/settings/SettingsLayout";
import practiceTheme from "@/components/practice/ui/practiceTheme.module.css";
import { getInterfaceCatalog, localizedSection } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import { TrainingShortcutContext } from "./TrainingShortcutContext";
import {
  badgesKey,
  conflictingTrainingBinding,
  isAssignableTrainingKey,
  overviewKey,
  ratingHotkeys,
  readTrainingKey,
  trainingHotkeyIds,
  trainingKeyLabel,
  type TrainingHotkeyId,
} from "./trainingHotkeys";
import styles from "./trainingShortcuts.module.css";

const dialogCopy = localizedSection("hotkeyDialog");
type Slot = 0 | 1;

function actionLabel(language: OnboardingLanguage, action: TrainingHotkeyId) {
  if (action === "audio") return platformV2Message(language, "senseCard.audio.play");
  if (action === "learn") return platformV2Message(language, "senseCard.learning.start");
  return getUiMessages(language).trainingHotkeys[action];
}

const shortcutIcons: Partial<Record<TrainingHotkeyId, LucideIcon>> = {
  hint: Lightbulb,
  details: MoreHorizontal,
  audio: Volume2,
  translation: Languages,
  search: Search,
};

function ShortcutActionLabel({ action, label }: { action: TrainingHotkeyId; label: string }) {
  const rating = (Object.keys(ratingHotkeys) as Rating[]).find(key => ratingHotkeys[key] === action);
  if (rating) return <RatingPreview rating={rating} label={label} />;
  if (action === "answer" || action === "learn") return <span className={styles.answerPreview}>{label}</span>;
  const Icon = shortcutIcons[action];
  return <span className={styles.actionLabel}>
    {Icon && <Icon size={16} aria-hidden="true" />}
    {label}
  </span>;
}

function FixedShortcuts({ language }: { language: OnboardingLanguage }) {
  const ui = getUiMessages(language).trainingHotkeys;
  const copy = dialogCopy[language];
  return <section className={styles.fixed}>
    <h3>{copy.fixed}</h3>
    <dl className={styles.list}>
      <div className={styles.row}><dt>{ui.overview}</dt><dd><kbd className={styles.key} dir="ltr">{overviewKey}</kbd></dd></div>
      <div className={styles.row}><dt>{copy.badges}</dt><dd><kbd className={styles.key} dir="ltr">{trainingKeyLabel(badgesKey)}</kbd></dd></div>
    </dl>
  </section>;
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
      data-colour-mode="app"
      aria-labelledby={titleId}
      initialFocusRef={closeRef}
      onDismiss={onClose}
    >
      <div className={styles.heading}>
        <h2 id={titleId}>{copy.title}</h2>
        <IconAction ref={closeRef} label={copy.close} className={styles.close} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </IconAction>
      </div>
      <dl className={styles.list}>
        {trainingHotkeyIds.map(action => {
          const keys = bindings[action].filter((key): key is string => key !== null);
          return <div className={styles.row} key={action}>
            <dt>{actionLabel(interfaceLanguage, action)}</dt>
            <dd>{keys.length ? keys.map(key => (
              <kbd className={styles.key} dir="ltr" key={key}>{trainingKeyLabel(key)}</kbd>
            )) : <span className={styles.muted}>{copy.unassigned}</span>}</dd>
          </div>;
        })}
      </dl>
      <FixedShortcuts language={interfaceLanguage} />
    </DialogSurface>
  );
}

export function TrainingShortcutSettings({ language }: { language: OnboardingLanguage }) {
  const { bindings, account } = React.useContext(TrainingShortcutContext);
  const [capture, setCapture] = React.useState<{ action: TrainingHotkeyId; slot: Slot }>();
  const [conflict, setConflict] = React.useState<TrainingHotkeyId>();
  const ui = getUiMessages(language);
  const copy = dialogCopy[language];
  const retry = getInterfaceCatalog(language).common.retry;
  const disabled = account?.loadStatus !== "ready";
  const clearCapture = () => { setCapture(undefined); setConflict(undefined); };

  useBackLayer(Boolean(capture), clearCapture);

  function handleKey(event: React.KeyboardEvent, action: TrainingHotkeyId, slot: Slot) {
    if (capture?.action !== action || capture.slot !== slot || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || event.nativeEvent.isComposing || account?.saving) return;
    if (event.key === "Escape") {
      clearCapture();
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

    clearCapture();
    void account?.save({ action, previousKey: bindings[action][slot], key: clear ? null : key }).then(setConflict);
  }

  return (
    <>
      <div className={styles.intro}>
        <Keyboard size={18} aria-hidden="true" />
        <p>{ui.settings.shortcutsHint}</p>
      </div>
      <div className={styles.editable} aria-busy={account?.saving || account?.loadStatus === "loading" || undefined}>
        {trainingHotkeyIds.map(action => {
          const label = actionLabel(language, action);
          const pair = bindings[action];
          const visibleSlots = pair[0] ? [1, 0] as const : [0] as const;
          return <SettingsRow key={action} title={<ShortcutActionLabel action={action} label={label} />} className={styles.bindingRow}>
            <div className={styles.slots}>
              {visibleSlots.map(slot => {
                const key = pair[slot];
                const value = key ? trainingKeyLabel(key) : copy.add;
                const active = capture?.action === action && capture.slot === slot;
                return <button
                  key={slot}
                  type="button"
                  className={`${styles.key} ${styles.slot}`}
                  data-empty={!key || undefined}
                  aria-label={`${label} ${slot + 1} (${active ? copy.capture : value})`}
                  aria-pressed={active}
                  aria-disabled={account?.saving || undefined}
                  disabled={disabled}
                  onClick={event => {
                    if (account?.saving) return;
                    event.currentTarget.focus();
                    setCapture(active ? undefined : { action, slot });
                    setConflict(undefined);
                  }}
                  onBlur={() => { if (active) clearCapture(); }}
                  onKeyDown={event => handleKey(event, action, slot)}
                >
                  {key ? <kbd dir="ltr">{value}</kbd> : <Plus size={15} aria-hidden="true" />}
                </button>;
              })}
            </div>
          </SettingsRow>;
        })}
        <div className={styles.settingsFooter}>
          <div className={styles.status} role="status">
            {conflict ? formatUiMessage(copy.conflict, { action: actionLabel(language, conflict) })
              : capture ? `${copy.capture}. ${copy.clear}`
              : account?.loadStatus === "error" || account?.saveError ? copy.error : ""}
            {account?.loadStatus === "error" && <ActionButton onClick={() => void account.refresh()}>{retry}</ActionButton>}
          </div>
          <ActionButton disabled={disabled || account?.saving} onClick={() => { clearCapture(); void account?.save({ reset: true }); }}>
            <RotateCcw size={14} aria-hidden="true" />
            {copy.restore}
          </ActionButton>
        </div>
      </div>
      <FixedShortcuts language={language} />
    </>
  );
}
