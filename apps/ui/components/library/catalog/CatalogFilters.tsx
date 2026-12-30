"use client";

import { ChoiceSelect } from "@/components/library/organization/ChoiceSelect";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import { catalogCopy } from "./copy";
import s from "./catalogFilters.module.css";

const allLabels = {
  topics: "allTopics", levels: "allLevels", goals: "allGoals", skills: "allSkills",
} as const;

type Props = {
  locale: InterfaceLanguage;
  dimension: keyof typeof allLabels;
  value: string;
  options: readonly { key: string; label: string }[];
  onChange: (value: string) => void;
};

export function CatalogFilter({ locale, dimension, value, options, onChange }: Props) {
  const copy = catalogCopy(locale);
  const all = copy[allLabels[dimension]];
  const choices = [{ id: "", label: all }, ...options.map(({ key, label }) => ({ id: key, label }))];
  return (
    <div className={s.filter} data-active={Boolean(value)} title={choices.find(option => option.id === value)?.label}>
      <ChoiceSelect label={copy[dimension]} locale={locale} value={value} options={choices} onChange={onChange} />
    </div>
  );
}
