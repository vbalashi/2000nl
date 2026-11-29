"use client";

import React, { useId, useRef, useState } from "react";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { getUiMessages } from "@/lib/uiMessages";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { LearningLanguageChoice } from "@/lib/preferences/learnerConfiguration";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import styles from "./learningLanguageWelcome.module.css";

export function LearningLanguageWelcome({ language, options, onConfirm }: {
  language: OnboardingLanguage;
  options: LearningLanguageChoice[];
  onConfirm: (codes: string[]) => Promise<void>;
}) {
  const copy = getUiMessages(language).learningLanguageWelcome;
  const title = useId();
  const description = useId();
  const [selected, setSelected] = useState(() => options.filter(option => !option.paused).map(option => option.code));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);

  return (
    <DialogSurface className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app" aria-labelledby={title} aria-describedby={description}
      data-training-hotkeys-suspended="true" onDismiss={() => {}}>
      <form onSubmit={async event => {
        event.preventDefault();
        if (submitting.current || selected.length === 0) return;
        submitting.current = true;
        setSaving(true);
        setFailed(false);
        try {
          await onConfirm(selected);
        } catch {
          setFailed(true);
        } finally {
          submitting.current = false;
          setSaving(false);
        }
      }}>
        <h2 id={title}>{copy.title}</h2>
        <p id={description}>{copy.description}</p>
        <fieldset aria-labelledby={title} disabled={saving}>
          {options.map(({ code }) => (
            <label key={code}>
              <input type="checkbox" checked={selected.includes(code)} onChange={event => {
                const checked = event.currentTarget.checked;
                setSelected(current => checked ? [...current, code] : current.filter(item => item !== code));
              }} />
              {languageDisplayName(language, code)}
            </label>
          ))}
        </fieldset>
        {failed && <p role="alert">{copy.error}</p>}
        <button type="submit" disabled={saving || selected.length === 0}>{saving ? copy.saving : copy.confirm}</button>
      </form>
    </DialogSurface>
  );
}
