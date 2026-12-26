"use client";
import React from "react";
import { searchCatalogLanguages, catalogLanguageLabel } from "@/lib/languages/languageCatalog";
import { LanguagePickerView, type LanguagePickerProps } from "./LanguagePickerView";

export function LanguagePicker(props: LanguagePickerProps) {
  return <LanguagePickerView {...props} search={searchCatalogLanguages} label={catalogLanguageLabel} />;
}
