"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { fetchCuratedLists } from "@/lib/training/listService";
import { getUiMessages } from "@/lib/uiMessages";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { ActionButton } from "../ui/ActionButton";
import { DialogSurface } from "../ui/DialogSurface";
import { IconAction } from "../ui/IconAction";
import theme from "../ui/practiceTheme.module.css";
import styles from "./learningLanguagesHelp.module.css";

export function LearningLanguagesHelp({ language }: { language: OnboardingLanguage }) {
  const [open, setOpen] = useState(false);
  const title = getUiMessages(language).learningLanguagesHelp.title;
  return <div>
    <button type="button" className={styles.link} aria-haspopup="dialog" aria-expanded={open}
      onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>{title}</button>
    {open && <LearningLanguagesHelpDialog language={language} onClose={() => setOpen(false)} />}
  </div>;
}

function LearningLanguagesHelpDialog({ language, onClose }: {
  language: OnboardingLanguage;
  onClose: () => void;
}) {
  const title = useId();
  const messages = getUiMessages(language);
  const copy = messages.learningLanguagesHelp;
  const [attempt, setAttempt] = useState(0);
  const [codes, setCodes] = useState<string[] | null>();

  useEffect(() => {
    let active = true;
    void fetchCuratedLists().then(lists => {
      if (active) setCodes([...new Set(lists.flatMap(list =>
        list.is_starter && list.language_code ? [list.language_code] : [],
      ))]);
    }).catch(() => { if (active) setCodes(null); });
    return () => { active = false; };
  }, [attempt]);

  const collator = new Intl.Collator(language);
  const names = codes?.map(code => ({ code, name: languageDisplayName(language, code) }))
    .sort((left, right) => collator.compare(left.name, right.name));
  return <DialogSurface className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app"
    lang={language} aria-labelledby={title} data-training-hotkeys-suspended="true" onDismiss={onClose}>
    <div className={styles.content}>
      <header className={styles.header}>
        <h2 id={title}>{copy.title}</h2>
        <IconAction label={getInterfaceCatalog(language).common.close} onClick={onClose}><X size={20} /></IconAction>
      </header>
      <p>{copy.body}</p>
      <h3>{copy.starters}</h3>
      {codes === undefined && <ReadPlaceholder label={messages.materialPreferences.loading} multiline/>}
      {codes === null && <div>
        <p role="alert">{messages.materialPreferences.loadError}</p>
        <ActionButton onClick={() => { setCodes(undefined); setAttempt(value => value + 1); }}>
          {messages.materialPreferences.retry}
        </ActionButton>
      </div>}
      {names?.length === 0 && <p>{copy.empty}</p>}
      {names && names.length > 0 && <ul role="list" className={styles.languages}>
        {names.map(item => <li key={item.code}>{item.name}</li>)}
      </ul>}
    </div>
  </DialogSurface>;
}
