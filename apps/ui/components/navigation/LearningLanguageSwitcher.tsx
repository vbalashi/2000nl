"use client";
import React, { useState } from "react";
import { Check, ChevronDown, Settings } from "lucide-react";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import s from "./AppFrame.module.css";

export function LearningLanguageSwitcher({ locale, value, disabled, languages, onChange, onManage, save }: {
  locale: OnboardingLanguage;
  value: string;
  disabled: boolean;
  onChange: (code: string) => void;
  languages: readonly string[];
  onManage?: () => void;
  save?: (code: string) => Promise<void>;
}) {

  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const onChangeRef = React.useRef(onChange);
  React.useLayoutEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  const close = React.useCallback(() => {
    anchor?.focus({ preventScroll: true });
    setAnchor(null);
    setFailed(false);
  }, [anchor]);
  const ui = getUiMessages(locale);
  const title = ui.statistics.learningLanguage;
  const name = languageDisplayName(locale, value);
  const slot = React.useRef<HTMLDivElement>(null);
  const measure = React.useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<"full" | "name" | "code">("name");
  React.useLayoutEffect(() => {
    const host = slot.current, sample = measure.current;
    if (!host || !sample || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      // Button padding, gap and chevron occupy 40px.
      const room = host.clientWidth - 40;
      setSize(sample.offsetWidth <= room ? "full" :
        sample.lastElementChild!.getBoundingClientRect().width <= room ? "name" : "code");
    };
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    observer.observe(sample);
    fit();
    return () => observer.disconnect();
  }, [locale, name]);
  const select = async (code: string) => {
    if (saving) return;
    if (value === code) { close(); return; }
    setSaving(true);
    setFailed(false);
    try {
      if (save) await save(code);
    } catch {
      setFailed(true);
      return;
    } finally {
      setSaving(false);
    }
    if (!slot.current) return;
    close();
    onChangeRef.current(code);
  };
  return <div ref={slot} className={s.languageSlot} data-size={size}>
    <span ref={measure} className={s.languageMeasure} aria-hidden>
      <span className={s.learning}>{ui.languageSwitcher.learning}</span><span className={s.languageName}>{name}</span>
    </span>
    <button className={s.languageButton} disabled={disabled} type="button"
      aria-label={title + " · " + name} title={title + " · " + name}
      aria-haspopup="menu" aria-expanded={!!anchor} aria-busy={saving || undefined}
      onClick={event => {
        if (saving) return;
        if (anchor) close();
        else setAnchor(event.currentTarget);
      }}>
      {size === "full" && <span className={s.learning}>{ui.languageSwitcher.learning}</span>}
      <span className={s.languageName}>{size === "code" ? value.toUpperCase() : name}</span>
      <ChevronDown size={14} aria-hidden />
    </button>
    {anchor && (!disabled || saving) && <ActionMenu anchor={anchor} language={locale} title={title} showTitle
      notice={saving ? ui.materialPreferences.saving : failed ? ui.materialPreferences.saveError : ui.languageSwitcher.hint}
      onClose={close} items={[
        ...languages.map(code => ({
          disabled: saving, id: code, label: languageDisplayName(locale, code), checked: value === code,
          trailingIcon: value === code ? <Check size={16} aria-hidden /> : undefined,
          onSelect: () => void select(code),
        })),
        ...(onManage ? [{disabled: saving, id: "manage", separatorBefore: true, label: ui.languageSwitcher.manage, icon: <Settings size={16} aria-hidden />,
          onSelect: () => { close(); onManage(); }}] : []),
      ]}/>}
  </div>;
}
