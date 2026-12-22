import React from "react";
import { BookOpen, ChevronRight } from "lucide-react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { useTrainingShortcut } from "../TrainingShortcutContext";
import styles from "./illustration.module.css";

export function FullArticleButton({buttonRef, language, busy, onOpen}: {
  buttonRef?: React.Ref<HTMLButtonElement>;
  language: OnboardingLanguage;
  busy?: boolean;
  onOpen: () => void;
}) {
  const shortcut = useTrainingShortcut("details");
  return (
    <button data-onboarding="details" data-details-article ref={buttonRef} type="button"
      className={styles.fullArticle} aria-keyshortcuts={!busy ? shortcut.aria : undefined}
      disabled={busy} onClick={event => {
        event.currentTarget.focus({preventScroll: true});
        onOpen();
      }}>
      <BookOpen size={18} aria-hidden/>
      {platformV2Message(language, "features.dictionaryMorphology.fullArticle")}
      {shortcut.badge}
      <ChevronRight size={16} aria-hidden/>
    </button>
  );
}
