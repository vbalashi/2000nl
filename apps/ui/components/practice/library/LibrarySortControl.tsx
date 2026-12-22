"use client";
import React, { useCallback, useState } from "react";
import { ArrowDownAZ, Check, History } from "lucide-react";
import { localizedSection } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { LibraryEntryFilters } from "@/lib/platform/librarySearchScope";
import { FrequencyProfileIcon } from "../vocabulary/FrequencyProfileIcon";
import { ActionMenu } from "../ui/ActionMenu";
import { IconAction } from "../ui/IconAction";
import workspace from "./libraryWorkspace.module.css";

export type LibrarySort = NonNullable<LibraryEntryFilters["sort"]>;
const copy = localizedSection("librarySorting");
const options: LibrarySort[] = ["alphabetical", "recent", "spoken", "written"];

export function LibrarySortControl({value, onChange, language}: {
  value: LibrarySort;
  onChange: (value: LibrarySort) => void;
  language: OnboardingLanguage;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const t = copy[language];
  const close = useCallback(() => { anchor?.focus({preventScroll:true}); setAnchor(null); }, [anchor]);
  const label = `${t.title}: ${t[value]}`;
  return <>
    <IconAction label={label} title={label} className={workspace.sortButton}
      aria-haspopup="menu" aria-expanded={Boolean(anchor)} onClick={event => setAnchor(event.currentTarget)}>
      {value === "alphabetical" ? <ArrowDownAZ size={18} aria-hidden /> :
        value === "recent" ? <History size={18} aria-hidden /> : <FrequencyProfileIcon profile={value} size={18}/>}
    </IconAction>
    {anchor && <ActionMenu anchor={anchor} title={t.title} language={language} onClose={close} notice={t.help}
      items={options.map(id => ({
        id, label:t[id], checked:id === value,
        description:id === "spoken" ? t.spokenHelp : id === "written" ? t.writtenHelp : undefined,
        trailingIcon:<Check size={14} aria-hidden visibility={id === value ? "visible" : "hidden"} />,
        onSelect:() => { onChange(id); close(); },
      }))} />}
  </>;
}
