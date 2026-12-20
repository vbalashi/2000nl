"use client";

import { ChoiceSelect } from "@/components/library/organization/ChoiceSelect";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import { catalogCopy } from "./copy";
import s from "./catalogFilters.module.css";

type Props = {
  locale: InterfaceLanguage;
  dimension: "topics" | "levels";
  value: string;
  options: readonly { key: string; label: string }[];
  onChange: (value: string) => void;
};

export function CatalogFilter({ locale, dimension, value, options, onChange }: Props) {
  const copy = catalogCopy(locale);
  const all = dimension === "topics" ? copy.allTopics : copy.allLevels;
  const choices = [{ id: "", label: all }, ...options.map(({ key, label }) => ({ id: key, label }))];
  return (
    <div className={s.filter} data-active={Boolean(value)} title={choices.find(option => option.id === value)?.label}>
      <ChoiceSelect label={copy[dimension]} locale={locale} value={value} options={choices} onChange={onChange} />
    </div>
  );
}
