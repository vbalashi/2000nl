"use client";

import React from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { SearchField } from "@/components/practice/ui/SearchField";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { interfaceDirection, type InterfaceLanguage } from "@/lib/i18n/registry";
import { translationChoices, translationCode, searchTranslations } from "@/lib/languages/translationChoices";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import styles from "./guestCardMedia.module.css";

const featuredCodes = ["ru", "en", "de", "pl", "uk", "fr", "es"];
export const guestLanguage = translationCode;

type Props = {
  language: InterfaceLanguage;
  sourceLanguage: string;
  initialLanguage?: string;
  initialView: "confirm" | "list";
  onChoose: (code: string) => void;
  onDismiss: () => void;
};

export function GuestTranslationDialog({ language, sourceLanguage, initialLanguage, initialView, onChoose, onDismiss }: Props) {
  const heading = React.useId();
  const search = React.useRef<HTMLInputElement>(null);
  const select = React.useRef<HTMLButtonElement>(null);
  const [view, setView] = React.useState(initialView);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(60);
  const { common, ui: { languagePicker }, features: { guestCollection: copy } } = getInterfaceCatalog(language);
  const choices = React.useMemo(() => {
    const items = translationChoices(language, initialLanguage).filter(item => item.code !== sourceLanguage);
    const first = [initialLanguage, ...featuredCodes];
    const priority = (code: string) => {
      const index = first.indexOf(code);
      return index < 0 ? first.length : index;
    };
    return items.sort((a, b) => priority(a.code) - priority(b.code));
  }, [language, initialLanguage, sourceLanguage]);
  const results = searchTranslations(choices, query);
  const selected = choices.find(item => item.code === initialLanguage);

  React.useEffect(() => {
    if (view === "list") search.current?.focus({ preventScroll: true });
  }, [view]);

  return (
    <DialogSurface className={styles.dialog} aria-labelledby={heading} onDismiss={onDismiss}
      data-testid="guest-translation-dialog" onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape" && event.target === search.current && !query.trim() && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onDismiss();
        }
      }}
      initialFocusRef={initialView === "confirm" ? select : search}
      lang={language} dir={interfaceDirection(language)}>
      <header className={styles.dialogHeader}>
        <h2 id={heading}>{view === "confirm" ? copy.translationLanguagePrompt : copy.chooseTranslationLanguage}</h2>
        <button type="button" className={styles.close} aria-label={common.close} onClick={onDismiss}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      {view === "confirm" && selected ? (
        <>
          <button type="button" ref={select} className={styles.select} onClick={() => setView("list")}>
            <bdi>{selected.name}</bdi>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          <button type="button" className={styles.confirm} onClick={() => onChoose(selected.code)}>
            {common.done}
          </button>
        </>
      ) : (
        <>
          <SearchField className={styles.search}>
            <input ref={search} dir="auto" aria-label={languagePicker.search} placeholder={languagePicker.placeholder}
              type="search" value={query} onChange={event => {
                setQuery(event.target.value);
                setLimit(60);
              }} />
          </SearchField>
          <div className={styles.results}>
            {results.slice(0, limit).map(item => {
              const label = item.name;
              const distinctNative = item.native && item.native.toLocaleLowerCase(item.code) !== label.toLocaleLowerCase(item.code);
              return (
                <button type="button" key={item.code} aria-current={initialLanguage === item.code ? true : undefined}
                  onClick={() => onChoose(item.code)}>
                  <span>
                    <bdi>{label}</bdi>
                    {distinctNative && <small lang={item.code}><bdi>{item.native}</bdi></small>}
                  </span>
                  {initialLanguage === item.code && <Check size={18} aria-hidden="true" />}
                </button>
              );
            })}
            {!results.length && <p role="status">{languagePicker.empty}</p>}
            {results.length > limit && (
              <button type="button" onClick={() => setLimit(value => value + 100)}>{languagePicker.more}</button>
            )}
          </div>
        </>
      )}
    </DialogSurface>
  );
}

export function guestTranslationLanguageLabel(language: InterfaceLanguage, code: string) {
  return languageDisplayName(language, code);
}
