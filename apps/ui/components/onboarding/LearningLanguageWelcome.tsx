"use client";

import React, { lazy, Suspense, useId, useRef, useState } from "react";
import { Check, ChevronRight, Globe, Plus } from "lucide-react";
import {
  CN, DE, DK, ES, FR, GB, GR, ID, IT, JP, KR, NL, NO, PL, PT, RO, SE, TR, UA, US, VN,
} from "country-flag-icons/react/3x2";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import { interfaceLanguages } from "@/lib/i18n/registry";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { LearningLanguageChoice } from "@/lib/preferences/learnerConfiguration";
import { getUiMessages } from "@/lib/uiMessages";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import styles from "./learningLanguageWelcome.module.css";

const LanguagePicker = lazy(() => import("@/components/practice/settings/LanguagePicker").then(
  module => ({ default: module.LanguagePicker }),
));

const flags = { CN, DE, DK, ES, FR, GB, GR, ID, IT, JP, KR, NL, NO, PL, PT, RO, SE, TR, UA, US, VN };
const localeRegions: Record<string, keyof typeof flags> = { en: "GB", no: "NO" };
const inlineStartLimit = 6;

function flagRegion(code: string) {
  try {
    const locale = new Intl.Locale(code);
    return locale.region ?? localeRegions[locale.language] ?? locale.maximize().region;
  } catch {
    return undefined;
  }
}

function LanguageFlag({ code }: { code: string }) {
  const region = flagRegion(code);
  const Flag = region && flags[region as keyof typeof flags];
  return Flag
    ? <Flag className={styles.flag} aria-hidden="true" focusable="false" />
    : <Globe className={styles.globe} aria-hidden="true" />;
}

export function LearningLanguageWelcome({ language, options, onConfirm, onRetry, onInterfaceLanguageChange }: {
  language: OnboardingLanguage;
  options: LearningLanguageChoice[];
  onConfirm: (codes: string[], addedCodes: string[]) => Promise<void>;
  onRetry: () => void;
  onInterfaceLanguageChange?: (language: OnboardingLanguage) => void;
}) {
  const messages = getUiMessages(language);
  const copy = messages.learningLanguageWelcome;
  const title = useId();
  const description = useId();
  const primaryGroup = useId();
  const [chosen, setChosen] = useState<string[]>();
  const [preferredStart, setPreferredStart] = useState<string>();
  const [added, setAdded] = useState<{ code: string; name: string }[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [startPickerOpen, setStartPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);

  const offered = new Set(options.map(option => option.code));
  const optionsWithLabels = [
    ...options.map(({ code }) => ({ code, name: languageDisplayName(language, code) })),
    ...added.filter(item => !offered.has(item.code)),
  ];
  const initiallyActive = options.filter(option => !option.paused).map(option => option.code);
  const checked = new Set(chosen ?? (initiallyActive.length ? initiallyActive : options.slice(0, 1).map(item => item.code)));
  const selected = optionsWithLabels.filter(item => checked.has(item.code));
  const primary = selected.find(item => item.code === preferredStart) ?? selected[0];
  const dialogClass = `${theme.theme} ${styles.dialog}`;

  function startOptions(closeOnChange: boolean) {
    return selected.map(({ code, name }) => (
      <label className={styles.startOption} key={code}>
        <input type="radio" name={primaryGroup} checked={primary?.code === code} onChange={() => {
          setPreferredStart(code);
          if (closeOnChange) setStartPickerOpen(false);
        }} />
        <span>{name}</span>
      </label>
    ));
  }

  return (
    <DialogSurface className={dialogClass} data-colour-mode="app" lang={language}
      aria-labelledby={title} aria-describedby={description} data-training-hotkeys-suspended="true" onDismiss={() => {}}>
      {onInterfaceLanguageChange && <label className={styles.interfaceLanguage}>
        <span>{messages.settings.interfaceLanguage}</span>
        <select value={language} disabled={saving} onChange={event => onInterfaceLanguageChange(event.currentTarget.value)}>
          {interfaceLanguages.map(item => <option key={item.code} value={item.code} lang={item.code}>{item.name}</option>)}
        </select>
      </label>}
      {options.length === 0 && added.length === 0 ? (
        <div className={styles.content}>
          <h2 id={title}>{copy.title}</h2>
          <p role="status" id={description}>{messages.materialPreferences.loading}</p>
          <ActionButton variant="primary" onClick={onRetry}>{messages.materialPreferences.retry}</ActionButton>
        </div>
      ) : <form className={styles.content} onSubmit={async event => {
        event.preventDefault();
        if (submitting.current || !primary) return;
        submitting.current = true;
        setSaving(true);
        setFailed(false);
        try {
          const codes = [primary.code, ...selected.filter(item => item !== primary).map(item => item.code)];
          await onConfirm(codes, codes.filter(code => !offered.has(code)));
        } catch {
          setFailed(true);
        } finally {
          submitting.current = false;
          setSaving(false);
        }
      }}>
        <header className={styles.header}>
          <h2 id={title}>{copy.title}</h2>
          <p id={description}>{copy.description}</p>
        </header>
        <fieldset className={styles.languageGrid} aria-labelledby={title} disabled={saving}>
          {optionsWithLabels.map(({ code, name }) => (
            <label key={code} className={styles.tile}>
              <input type="checkbox" className={styles.tileInput} checked={checked.has(code)} onChange={event => {
                const enabled = event.currentTarget.checked;
                setChosen(enabled ? [...checked, code] : [...checked].filter(item => item !== code));
                if (!enabled && preferredStart === code) setPreferredStart(undefined);
              }} />
              <span className={styles.mark} aria-hidden="true"><Check size={13} strokeWidth={2.6} /></span>
              <LanguageFlag code={code} />
              <span className={styles.languageName}>{name}</span>
            </label>
          ))}
        </fieldset>
        <button type="button" className={styles.add} disabled={saving}
          aria-haspopup="dialog" aria-expanded={pickerOpen} onClick={() => setPickerOpen(true)}>
          <Plus size={19} aria-hidden="true" /> {copy.addLanguage}
        </button>
        {selected.length > 1 && <fieldset className={styles.start} disabled={saving}>
          <legend>{copy.startWith}</legend>
          {selected.length <= inlineStartLimit
            ? <div className={styles.startGrid}>{startOptions(false)}</div>
            : <button type="button" className={styles.startMenu} aria-haspopup="dialog" aria-expanded={startPickerOpen}
                onClick={() => setStartPickerOpen(true)}>
                <span>{primary?.name}</span>
                <span className={styles.change}>{copy.changeStart}<ChevronRight size={17} aria-hidden="true" /></span>
              </button>}
        </fieldset>}
        {failed && <p role="alert">{copy.error}</p>}
        <footer className={styles.footer}>
          <p>{copy.settingsHint}</p>
          <ActionButton className={styles.confirm} variant="primary" type="submit"
            disabled={saving || !primary}>{saving ? copy.saving : copy.confirm}</ActionButton>
        </footer>
      </form>}
      {pickerOpen && <Suspense fallback={null}>
        <LanguagePicker language={language} purpose="learning" title={copy.addLanguage}
          onChoose={item => {
            if (!offered.has(item.code) && !added.some(choice => choice.code === item.code)) {
              setAdded([...added, { code: item.code, name: languageDisplayName(language, item.code, item.name) }]);
            }
            setChosen([...new Set([...checked, item.code])]);
          }} onClose={() => setPickerOpen(false)} />
      </Suspense>}
      {startPickerOpen && <DialogSurface className={dialogClass} data-colour-mode="app"
        aria-label={copy.startWith} onDismiss={() => setStartPickerOpen(false)}>
        <div className={styles.content}>
          <h2>{copy.startWith}</h2>
          <div className={styles.startGrid}>{startOptions(true)}</div>
          <ActionButton onClick={() => setStartPickerOpen(false)}>{messages.languagePicker.close}</ActionButton>
        </div>
      </DialogSurface>}
    </DialogSurface>
  );
}
