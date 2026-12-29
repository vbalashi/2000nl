"use client";

import React from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { SearchField } from "@/components/practice/ui/SearchField";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { interfaceDirection, type InterfaceLanguage } from "@/lib/i18n/registry";
import { catalogLanguages, catalogLanguageLabel, normalizeLanguageSearch, searchCatalogLanguages } from "@/lib/languages/languageCatalog";
import styles from "./guestCardMedia.module.css";

const featuredCodes = ["ru", "en", "de", "pl", "uk", "fr", "es"];
const byCode = new Map(catalogLanguages.flatMap(item => item.codes.map(code => [code, item])));
export const guestLanguage = (locale: string) => {
  const base = locale.toLowerCase().split(/[-_]/)[0];
  return byCode.get(base)?.code;
};

function guestMatches(query: string, language: InterfaceLanguage) {
  const term = normalizeLanguageSearch(query.trim());
  const matches = searchCatalogLanguages(query, language);
  // The shared search already puts exact codes first. Prefer “English”
  // over longer names containing “English” when searching by name, too.
  if (matches.length < 2 || matches[0].codes.includes(term)) return matches;
  const exact = matches.findIndex(item =>
    [item.name, item.native, catalogLanguageLabel(language, item)].some(value => normalizeLanguageSearch(value) === term));
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  return matches;
}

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
  const languageIds = Array.from(new Set(initialLanguage ? [initialLanguage, ...featuredCodes] : featuredCodes));
  const results = (query.trim()
    ? guestMatches(query, language)
    : languageIds.flatMap(code => byCode.get(code) ?? []))
    .filter(item => item.code !== sourceLanguage);
  const selected = initialLanguage ? byCode.get(initialLanguage) : undefined;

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
            <bdi>{catalogLanguageLabel(language, selected)}</bdi>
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
              const label = catalogLanguageLabel(language, item);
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
  const item = byCode.get(code);
  return item ? catalogLanguageLabel(language, item) : code;
}
