"use client";
import React, { useMemo } from "react";
import { LanguagePickerView, type LanguagePickerProps } from "@/components/practice/settings/LanguagePickerView";
import { interfaceLanguages } from "@/lib/i18n/registry";
import { languageAutonym, languageDisplayName } from "@/lib/languages/languageDisplayName";

// This is a shortlist for setup, not a provider capability table. Settings retains the full catalog.
const translationLanguages = [
  "bg", "bn", "ca", "cs", "da", "el", "et", "fi", "he", "hi", "hu", "id", "ja", "ko",
  "lt", "lv", "ms", "nb", "ro", "sk", "sl", "sr", "sv", "th", "ur", "vi", "zh",
];
const normalize = (value: string) =>
  value.trim().normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function WelcomeLanguagePicker({learningCodes, savedCode, ...props}: LanguagePickerProps & {
  learningCodes: string[];
  savedCode?: string | null;
}) {
  const { language, selectedCode, purpose } = props;
  const items = useMemo(() => {
    const codes = new Set(purpose === "learning" ? learningCodes :
      [...interfaceLanguages.map(item => item.code), ...translationLanguages]);
    // Replaying setup must not discard an existing choice outside the shortlist.
    for (const code of [savedCode, selectedCode]) {
      if (code && code !== "off") codes.add(code);
    }
    const collator = new Intl.Collator(language);
    return [...codes].map(code => {
      const name = languageDisplayName(language, code);
      const native = languageAutonym(code);
      const search = normalize([name, native, code, languageDisplayName("en", code)].join(" "));
      return {code, codes:[code], name, native, search};
    }).sort((a,b) => {
      if (purpose === "translation") {
        if (a.code === selectedCode) return -1;
        if (b.code === selectedCode) return 1;
      }
      return collator.compare(a.name, b.name);
    });
  }, [learningCodes, language, purpose, savedCode, selectedCode]);
  return <LanguagePickerView {...props} onboarding label={(_, item) => item.name}
    search={query => {
      const term = normalize(query);
      return items.filter(item => item.search.includes(term));
    }} />;
}
