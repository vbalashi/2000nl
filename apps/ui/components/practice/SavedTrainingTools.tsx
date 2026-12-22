"use client";

import React, { useState } from "react";
import { BookOpen, Check, ChevronDown, Languages, Plus } from "lucide-react";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { ActionButton } from "./ui/ActionButton";
import { ActionMenu } from "./ui/ActionMenu";
import { useListSearch } from "./ui/useListSearch";
import type { TrainingOverviewItem } from "./TrainingOverview";
import s from "./savedTrainingTools.module.css";

export type TrainingLanguage = { id: string; label: string };
export type TrainingListFilter = { query: string; language: string };

function fold(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function matchesTraining(item: TrainingOverviewItem, filter: TrainingListFilter) {
  if (filter.language && item.languageCode !== filter.language) return false;
  const text = fold([item.name, item.materialTitle].filter(Boolean).join(" "));
  return fold(filter.query).trim().split(/\s+/).every(term => text.includes(term));
}

/** A list filter never changes the active language, selected recipe or paused session. */
function LanguageFilter({ language, languages, value, onChange }: {
  language: OnboardingLanguage;
  languages: TrainingLanguage[];
  value: string;
  onChange: (id: string) => void;
}) {
  const copy = getInterfaceCatalog(language).features.trainingCollections.overview;
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const close = () => {
    anchor?.focus({ preventScroll: true });
    setAnchor(null);
  };
  const label = languages.find(option => option.id === value)?.label ?? copy.allLanguages;
  return <>
    <button type="button" className={s.language} aria-label={copy.language + " · " + label}
      title={label} aria-haspopup="menu" aria-expanded={Boolean(anchor)}
      onClick={event => setAnchor(event.currentTarget)}>
      {value ? <b aria-hidden>{value.toUpperCase()}</b> : <Languages size={17} aria-hidden />}
      <span>{label}</span>
      <ChevronDown size={13} aria-hidden />
    </button>
    {anchor && <ActionMenu anchor={anchor} title={copy.language} onClose={close} language={language}
      items={[{id:"", label:copy.allLanguages}, ...languages].map(option => ({
        ...option, checked: value === option.id,
        trailingIcon: value === option.id ? <Check size={16} aria-hidden /> : undefined,
        onSelect: () => {onChange(option.id); close();},
      }))} />}
  </>;
}

export function SavedTrainingTools({ language, filter, onChange, languages, canFilter, create, onCreate, onBrowse }: {
  filter: TrainingListFilter;
  onChange: (filter: TrainingListFilter) => void;
  language: OnboardingLanguage;
  languages: TrainingLanguage[];
  canFilter: boolean;
  create: string;
  onCreate: () => void;
  onBrowse?: () => void;
}) {
  const { trainingCollections: {overview:copy}, editorialCatalog } = getInterfaceCatalog(language).features;
  const multilingual = canFilter && languages.length > 1;
  const search = useListSearch({
    label:copy.search, placeholder:copy.searchHint, clear:copy.clearSearch, enabled:canFilter,
    value:filter.query, onChange:query=>onChange({...filter, query}),
  });
  return <div className={s.tools}>
    <div className={s.actions} data-multilingual={multilingual || undefined}>
      {onBrowse && <ActionButton onClick={onBrowse}>
        <BookOpen size={16} aria-hidden />{editorialCatalog.tab}
      </ActionButton>}
      <div className={s.filters}>
        {multilingual && <LanguageFilter language={language} languages={languages} value={filter.language}
          onChange={language => onChange({...filter, language})} />}
        {search.toggle}
      </div>
      <ActionButton data-onboarding="create-training" aria-label={create} onClick={onCreate}>
        <Plus size={16} aria-hidden /><span className={s.full}>{create}</span>
        <span className={s.short}>{copy.createShort}</span>
      </ActionButton>
    </div>
    {search.field}
  </div>;
}
