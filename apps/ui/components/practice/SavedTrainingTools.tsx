"use client";

import React from "react";
import { BookOpen, Plus } from "lucide-react";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { ActionButton } from "./ui/ActionButton";
import { useListSearch } from "./ui/useListSearch";
import type { TrainingOverviewItem } from "./TrainingOverview";
import s from "./savedTrainingTools.module.css";

export type TrainingListFilter = { query: string };

function fold(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function matchesTraining(item: TrainingOverviewItem, filter: TrainingListFilter) {
  const text = fold([item.name, item.materialTitle].filter(Boolean).join(" "));
  return fold(filter.query).trim().split(/\s+/).every(term => text.includes(term));
}

export function SavedTrainingTools({ language, filter, onChange, canFilter, create, onCreate, onBrowse }: {
  filter: TrainingListFilter;
  onChange: (filter: TrainingListFilter) => void;
  language: OnboardingLanguage;
  canFilter: boolean;
  create: string;
  onCreate: () => void;
  onBrowse?: () => void;
}) {
  const { trainingCollections: {overview:copy}, editorialCatalog } = getInterfaceCatalog(language).features;
  const search = useListSearch({
    label:copy.search, placeholder:copy.searchHint, clear:copy.clearSearch, enabled:canFilter,
    value:filter.query, onChange:query=>onChange({...filter, query}),
  });
  return <div className={s.tools}>
    <div className={s.actions}>
      {onBrowse && <ActionButton onClick={onBrowse}>
        <BookOpen size={16} aria-hidden />{editorialCatalog.tab}
      </ActionButton>}
      <div className={s.filters}>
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
