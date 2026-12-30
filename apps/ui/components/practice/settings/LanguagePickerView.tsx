"use client";
import { SearchField } from "../ui/SearchField";
import React, { useState, useRef, useEffect } from "react";
import { getUiMessages, formatUiCount } from "@/lib/uiMessages";
import { interfaceDirection } from "@/lib/i18n/registry";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { CatalogLanguage } from "@/lib/languages/languageCatalog";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { IconAction } from "@/components/practice/ui/IconAction";
import { Check, X } from "lucide-react";
import s from "./languagePicker.module.css";
export type LanguagePickerProps = {
  title: string;
  language: OnboardingLanguage;
  selectedCode?: string | null;
  excludeCode?: string;
  purpose?: "learning" | "translation";
  onChoose: (item: CatalogLanguage) => void;
  onClose: () => void;
};

export function LanguagePickerView({
  title, language, selectedCode, excludeCode, purpose = "translation", onChoose, onClose,
  onboarding = false, search, label,
}: LanguagePickerProps & {
  onboarding?: boolean;
  search: (query: string, language: string) => CatalogLanguage[];
  label: (language: string, item: CatalogLanguage) => string;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    searchRef.current?.focus();
  }, []);
  const copy = getUiMessages(language).languagePicker;
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(60);
  const matches = search(query, language);
  const results = excludeCode ? matches.filter(item => !item.codes.includes(excludeCode)) : matches;
  return (
    <DialogSurface
      onDismiss={onClose}
      className={onboarding ? `${s.picker} ${s.showSelectionMark}` : s.picker}
      aria-label={title}
      lang={language}
      dir={interfaceDirection(language)}
    >
      <header>
        <h2>{title}</h2>
        <IconAction label={copy.close} onClick={onClose}>
          <X size={20} />
        </IconAction>
      </header>
      <SearchField className={s.searchField}><input
        ref={searchRef}
        aria-label={copy.search}
        placeholder={copy.placeholder}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setLimit(60);
        }}
      /></SearchField>
      <p>
        {formatUiCount(language, results.length, copy, "language")}{!onboarding && purpose === "learning" && <span> · ISO 639-3</span>}
      </p>
      <div className={s.results}>
        {results.slice(0, limit).map((item) => (
          <button
            type="button"
            key={item.code}
            aria-current={selectedCode === item.code ? "true" : undefined}
            onClick={() => {
              onChoose(item);
              onClose();
            }}
          >
            <span>
              {label(language, item)}
              {item.native &&
                item.native !== item.name &&
                item.native !== item.code && (
                  <small lang={item.code}>{item.native}</small>
                )}
            </span>
            <small>{item.code}</small>
            {onboarding && (
              <Check className={s.selectionMark} size={16} aria-hidden="true"
                visibility={selectedCode === item.code ? "visible" : "hidden"} />
            )}
          </button>
        ))}
        {!results.length && <p>{copy.empty}</p>}
        {results.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((value) => value + 100)}
          >
            {copy.more}
          </button>
        )}
      </div>
      {!onboarding && <footer>
        {purpose === "learning" ? copy.learningFooter : copy.footer}
      </footer>}
    </DialogSurface>
  );
}
