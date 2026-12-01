"use client";

import React, { useId, useRef, useState } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { getUiMessages } from "@/lib/uiMessages";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { LearningLanguageChoice } from "@/lib/preferences/learnerConfiguration";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import styles from "./learningLanguageWelcome.module.css";

export function LearningLanguageWelcome({ language, options, onConfirm, onRetry }: {
  language: OnboardingLanguage;
  options: LearningLanguageChoice[];
  onConfirm: (codes: string[]) => Promise<void>;
  onRetry: () => void;
}) {
  const messages = getUiMessages(language);
  const copy = messages.learningLanguageWelcome;
  const title = useId();
  const description = useId();
  const defaultPrimary = options.find(option => !option.paused)?.code ?? options[0]?.code;
  const [chosenPrimary, setPrimary] = useState(defaultPrimary);
  const primary = options.some(option => option.code === chosenPrimary) ? chosenPrimary : defaultPrimary;
  const [chosenAdditional, setAdditional] = useState<string[]>();
  const additional = chosenAdditional ?? options
    .filter(option => !option.paused && option.code !== defaultPrimary)
    .map(option => option.code);
  const otherOptions = options.filter(option => option.code !== primary);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);

  return (
    <DialogSurface className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app" aria-labelledby={title} aria-describedby={description}
      data-training-hotkeys-suspended="true" onDismiss={() => {}}>
      {options.length === 0 ? (
        <div className={styles.waiting}>
          <h2 id={title}>{copy.title}</h2>
          <p role="status" id={description}>{messages.materialPreferences.loading}</p>
          <ActionButton variant="primary" onClick={onRetry}>{messages.materialPreferences.retry}</ActionButton>
        </div>
      ) : <form onSubmit={async event => {
        event.preventDefault();
        if (submitting.current || !primary) return;
        submitting.current = true;
        setSaving(true);
        setFailed(false);
        try {
          const selected = otherOptions.filter(option => additional.includes(option.code));
          await onConfirm([primary, ...selected.map(option => option.code)]);
        } catch {
          setFailed(true);
        } finally {
          submitting.current = false;
          setSaving(false);
        }
      }}>
        <h2 id={title}>{copy.title}</h2>
        <p id={description}>{copy.description}</p>
        <select aria-labelledby={title} value={primary ?? ""} disabled={saving}
          onChange={event => {
            const code = event.currentTarget.value;
            setPrimary(code);
            setAdditional(additional.filter(item => item !== code));
          }}>
          {options.map(({ code }) => <option key={code} value={code}>{languageDisplayName(language, code)}</option>)}
        </select>
        {otherOptions.length > 0 && (
          <fieldset disabled={saving}>
            <legend>{copy.additional}</legend>
            {otherOptions.map(({ code }) => (
              <label key={code}>
                <input type="checkbox" checked={additional.includes(code)} onChange={event => {
                  const checked = event.currentTarget.checked;
                  setAdditional(checked ? [...additional, code] : additional.filter(item => item !== code));
                }} />
                {languageDisplayName(language, code)}
              </label>
            ))}
          </fieldset>
        )}
        {failed && <p role="alert">{copy.error}</p>}
        <ActionButton variant="primary" type="submit" disabled={saving || !primary}>{saving ? copy.saving : copy.confirm}</ActionButton>
      </form>}
    </DialogSurface>
  );
}
