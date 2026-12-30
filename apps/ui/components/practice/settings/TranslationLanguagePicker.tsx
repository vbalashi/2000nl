"use client";
import React from "react";
import { searchTranslations, translationChoices } from "@/lib/languages/translationChoices";
import { LanguagePickerView, type LanguagePickerProps } from "./LanguagePickerView";

export function TranslationLanguagePicker(props: LanguagePickerProps) {
  const items = React.useMemo(() => translationChoices(props.language, props.selectedCode),
    [props.language, props.selectedCode]);
  return <LanguagePickerView {...props} label={(_, item) => item.name}
    search={query => searchTranslations(items, query)} />;
}
