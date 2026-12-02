"use client";

import React, { lazy, Suspense, useId, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Globe, Plus } from "lucide-react";
import {
  CN, DE, DK, ES, FR, GB, GR, ID, IT, JP, KR, NL, NO, PL, PT, RO, SE, TR, UA, US, VN,
} from "country-flag-icons/react/3x2";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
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
const starterTileLimit = 5;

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

export function LearningLanguageWelcome({ language, options, onConfirm, onRetry, onInterfaceLanguageChange, languageSaving, retryLanguageSave }: {
  language: OnboardingLanguage;
  options: LearningLanguageChoice[];
  onConfirm: (codes: string[], addedCodes: string[]) => Promise<void>;
  onRetry: () => void;
  languageSaving?: boolean;
  retryLanguageSave?: () => void;
  onInterfaceLanguageChange?: (language: OnboardingLanguage) => void;
}) {
  const messages = getUiMessages(language);
  const copy = messages.learningLanguageWelcome;
  const title = useId();
  const description = useId();
  const startLabel = useId();
  const [chosen, setChosen] = useState<string[]>();
  const [preferredStart, setPreferredStart] = useState<string>();
  const [added, setAdded] = useState<{ code: string; name: string }>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [interfaceAnchor, setInterfaceAnchor] = useState<HTMLButtonElement>();
  const [startAnchor, setStartAnchor] = useState<HTMLButtonElement>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);

  const offered = new Set(options.map(option => option.code));
  const starterOptions = options.slice(0, starterTileLimit);
  const extra = added && !starterOptions.some(option => option.code === added.code) ? added : undefined;
  const optionsWithLabels = [
    ...starterOptions.map(({ code }) => ({ code, name: languageDisplayName(language, code) })),
    ...(extra ? [{ code: extra.code, name: languageDisplayName(language, extra.code, extra.name) }] : []),
  ];
  const initiallyActive = starterOptions.filter(option => !option.paused).map(option => option.code);
  const ordered = (chosen ?? (initiallyActive.length ? initiallyActive : starterOptions.slice(0, 1).map(item => item.code)))
    .filter(code => optionsWithLabels.some(option => option.code === code));
  const checked = new Set(ordered);
  const selected = optionsWithLabels.filter(item => checked.has(item.code));
  const primary = selected.find(item => item.code === preferredStart)
    ?? selected.find(item => item.code === ordered[0]);
  const dialogClass = `${theme.theme} ${styles.dialog}`;

  function selectLanguage(code: string) {
    if (checked.has(code)) return;
    // The first deliberate selection takes priority over a preselected suggestion.
    setChosen(chosen ? [...ordered, code] : [code, ...ordered]);
  }

  return (
    <DialogSurface className={dialogClass} data-colour-mode="app" lang={language}
      aria-labelledby={title} aria-describedby={description} data-training-hotkeys-suspended="true" onDismiss={() => {}}>
      {onInterfaceLanguageChange && <div className={styles.interfaceLanguage}>
        <span>{messages.settings.interfaceLanguage}</span>
        <button type="button" className={styles.interfaceButton} aria-label={messages.settings.interfaceLanguage}
          aria-haspopup="menu" aria-expanded={Boolean(interfaceAnchor)} disabled={saving || languageSaving}
          onClick={event => setInterfaceAnchor(interfaceAnchor ? undefined : event.currentTarget)}>
          {interfaceLanguages.find(item => item.code === language)?.name}
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {interfaceAnchor && <ActionMenu anchor={interfaceAnchor} title={messages.settings.interfaceLanguage} language={language}
          onClose={() => setInterfaceAnchor(undefined)}
          items={interfaceLanguages.map(item => ({
            id: item.code, label: item.name, checked: item.code === language,
            icon: item.code === language ? <Check size={14} aria-hidden="true" /> : undefined,
            onSelect: () => { setInterfaceAnchor(undefined); onInterfaceLanguageChange(item.code); },
          }))} />}
      </div>}
      {retryLanguageSave && <p role="alert">{messages.materialPreferences.saveError}{" "}
        <button type="button" onClick={retryLanguageSave}>{messages.materialPreferences.retry}</button>
      </p>}
      {options.length === 0 ? (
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
                if (event.currentTarget.checked) {
                  selectLanguage(code);
                } else {
                  setChosen(ordered.filter(item => item !== code));
                  if (preferredStart === code) setPreferredStart(undefined);
                  if (extra?.code === code) setAdded(undefined);
                }
              }} />
              <span className={styles.mark} aria-hidden="true"><Check size={13} strokeWidth={2.6} /></span>
              <LanguageFlag code={code} />
              <span className={styles.languageName}>{name}</span>
            </label>
          ))}
          {!extra && <button type="button" className={`${styles.tile} ${styles.add}`}
            aria-haspopup="dialog" aria-expanded={pickerOpen} onClick={() => setPickerOpen(true)}>
            <Plus size={22} aria-hidden="true" />
            <span className={styles.languageName}>{copy.addLanguage}</span>
          </button>}
        </fieldset>
        <div className={styles.start}>
          <span id={startLabel}>{copy.startWith}</span>
          <button type="button" className={styles.startMenu} aria-describedby={startLabel}
            aria-haspopup="menu" aria-expanded={Boolean(startAnchor)} disabled={saving || !primary}
            onClick={event => setStartAnchor(startAnchor ? undefined : event.currentTarget)}>
            <span className={styles.primaryName}>{primary?.name ?? "—"}</span>
            <span className={styles.change}>{copy.changeStart}<ChevronRight size={17} aria-hidden="true" /></span>
          </button>
          {startAnchor && <ActionMenu anchor={startAnchor} title={copy.startWith} language={language}
            onClose={() => setStartAnchor(undefined)}
            items={selected.map(item => ({
              id: item.code, label: item.name, checked: item.code === primary?.code,
              icon: item.code === primary?.code ? <Check size={14} aria-hidden="true" /> : undefined,
              onSelect: () => { setPreferredStart(item.code); setStartAnchor(undefined); },
            }))} />}
        </div>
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
            if (!starterOptions.some(option => option.code === item.code)) setAdded(item);
            selectLanguage(item.code);
          }} onClose={() => setPickerOpen(false)} />
      </Suspense>}
    </DialogSurface>
  );
}
