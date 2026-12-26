"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";

import React, { useId, useRef, useState } from "react";
import { Check, ChevronDown, ArrowLeft, X } from "lucide-react";
import { PendingLabel } from "@/components/practice/ui/ReadPlaceholder";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import { interfaceDirection, interfaceLanguages } from "@/lib/i18n/registry";
import { getOnboardingTranslation, type OnboardingLanguage } from "@/lib/onboardingI18n";
import type { LearningLanguageChoice } from "@/lib/preferences/learnerConfiguration";
import { getUiMessages } from "@/lib/uiMessages";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { tourCopy } from "@/lib/onboarding/model";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import styles from "./learningLanguageWelcome.module.css";
import { WelcomeLanguagePicker } from "./WelcomeLanguagePicker";

export function LearningLanguageWelcome({ language, options, availableLearning = [], onConfirm, onRetry, onInterfaceLanguageChange, languageSaving, retryLanguageSave, translationLanguage, initialLearning, initialTranslation, translationOnly, onCancel }: {
  language: OnboardingLanguage;
  options: LearningLanguageChoice[];
  availableLearning?: LearningLanguageChoice[];
  onConfirm: (codes: string[], addedCodes: string[], setup: { translation: string; startTour: boolean }) => Promise<void>;
  onRetry: () => void;
  languageSaving?: boolean;
  retryLanguageSave?: () => void;
  onInterfaceLanguageChange?: (language: OnboardingLanguage) => void | Promise<unknown>;
  translationLanguage?: string | null;
  onCancel?: () => void;
  initialLearning?: string;
  translationOnly?: boolean;
  initialTranslation?: string;
}) {
  const messages = getUiMessages(language), copy = messages.learningLanguageWelcome, tour = tourCopy[language];
  const buttons = getOnboardingTranslation(language).onboarding.buttons;
  const title = useId(), description = useId();
  const [step, setStep] = useState(translationOnly ? 2 : 0);
  const [learning, setLearning] = useState(initialLearning);
  const [translation, setTranslation] = useState(() => initialTranslation ?? (translationLanguage && translationLanguage !== "off" ? translationLanguage : language));
  const [picker, setPicker] = useState<"learning" | "translation">();
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const [pendingTour, setPendingTour] = useState<boolean | null>(null);
  const saving = pendingTour !== null;
  const [failed, setFailed] = useState(false);
  const [interfacePending, setInterfacePending] = useState(false), [interfaceFailed, setInterfaceFailed] = useState(false);
  const submitting = useRef(false);
  const learningOptions = options.length ? options : availableLearning;
  const hasSelectedLearning = learningOptions.some(item => item.code === learning);
  const preferredLearning = learningOptions.find(item => item.code === "nl" && !item.paused)
    ?? learningOptions.find(item => !item.paused)
    ?? learningOptions[0];
  const selectedLearning = (translationOnly || hasSelectedLearning ? learning : preferredLearning?.code) ?? "";
  const offered = options.some(item => item.code === selectedLearning);
  const headings = [tour.interfaceTitle, copy.singleTitle, tour.translationTitle, copy.offerTitle];
  const descriptions = [tour.interfaceBody, copy.settingsHint, tour.translationNotice, copy.offerBody];
  const goBack = () => {
    if (submitting.current || interfacePending) return;
    if (anchor) setAnchor(undefined);
    else if (picker) setPicker(undefined);
    else if (!translationOnly && step > 0) setStep(step - 1);
    else onCancel?.();
  };
  const canGoBack = !translationOnly && step > 0 || Boolean(onCancel);
  useBackLayer(canGoBack, goBack);

  // A refresh may reorder the offer or remove the language the learner accepted.
  // Show any replacement on the learning step before allowing it to be saved.
  if (!translationOnly && step > 1 && !saving && !hasSelectedLearning) {
    setPicker(undefined);
    setStep(1);
  }

  const submit = async (startTour: boolean) => {
    if (submitting.current || !selectedLearning || !translation) return;
    submitting.current = true; setPendingTour(startTour); setFailed(false);
    try { await onConfirm([selectedLearning], offered ? [] : [selectedLearning], { translation, startTour }); }
    catch { setFailed(true); }
    finally { submitting.current = false; setPendingTour(null); }
  };
  const advance = () => {
    if (translationOnly) return void submit(false);
    if (step === 1) setLearning(selectedLearning);
    setStep(step + 1);
  };
  return <DialogSurface backLayer={false} closedby={canGoBack ? "closerequest" : "none"} onCancel={goBack}
    className={`${theme.theme} ${styles.dialog}`} data-colour-mode="app" lang={language} dir={interfaceDirection(language)}
    aria-labelledby={title} aria-describedby={description} data-training-hotkeys-suspended="true" onDismiss={() => {}}>
    <div className={`${styles.content} ${styles.wizardContent}`}>
      <div className={styles.topBack}>{!translationOnly && step > 0 && <button type="button" className={styles.backButton} disabled={saving || interfacePending} onClick={goBack}><ArrowLeft size={18}/>{buttons.back}</button>}{onCancel && <button type="button" className={styles.cancelButton} disabled={saving || interfacePending} aria-label={getInterfaceCatalog(language).common.close} onClick={onCancel}><X size={18}/></button>}</div>
      <header className={`${styles.header} ${styles.wizardHeader}`}>
        <div><h2 id={title}>{headings[step]}</h2><p id={description}>{descriptions[step]}</p></div>
        {/* Reserve exactly the tallest language step in this locale, including zoom and wrapping. */}
        {!translationOnly && step < 3 && headings.slice(0, 3).map((heading, index) => index !== step &&
          <div key={index} aria-hidden="true" className={styles.measureStep}
            data-heading={heading} data-description={descriptions[index]} />)}
      </header>
      {step === 0 && <>
        <button type="button" className={styles.startMenu} disabled={saving || languageSaving || interfacePending} aria-haspopup="menu"
          aria-expanded={Boolean(anchor)} onClick={event => setAnchor(event.currentTarget)}>
          {interfaceLanguages.find(item => item.code === language)?.name}<ChevronDown size={18} aria-hidden="true" />
        </button>
        {anchor && <ActionMenu anchor={anchor} title={messages.settings.interfaceLanguage} language={language} onClose={() => setAnchor(undefined)}
          items={interfaceLanguages.map(item => ({id:item.code,label:item.name,checked:item.code===language,
            trailingIcon:<Check className={styles.selectionMark} size={16} aria-hidden="true" visibility={item.code === language ? "visible" : "hidden"} />,
            onSelect:async()=>{
              setAnchor(undefined); setInterfacePending(true); setInterfaceFailed(false);
              try { await onInterfaceLanguageChange?.(item.code); }
              catch { setInterfaceFailed(true); }
              finally { setInterfacePending(false); }
            }}))}/>}
        {retryLanguageSave && <p role="alert">{messages.materialPreferences.saveError}{" "}<button type="button" onClick={retryLanguageSave}>{messages.materialPreferences.retry}</button></p>}
      </>}
      {step === 1 && (selectedLearning
        ? <button type="button" className={styles.startMenu} aria-haspopup="dialog" onClick={() => setPicker("learning")}>
          {languageDisplayName(language, selectedLearning)}<ChevronDown size={18} aria-hidden="true" />
        </button>
        : <div>
          <p role="status">{messages.learningLanguagesHelp.empty}</p>
          <ActionButton onClick={onRetry}>{messages.materialPreferences.retry}</ActionButton>
        </div>)}
      {step === 2 && <button type="button" className={styles.startMenu} aria-haspopup="dialog" onClick={() => setPicker("translation")}>
        {!translation ? getInterfaceCatalog(language).features.guestCollection.chooseTranslationLanguage : translation === "off" ? messages.settings.off : languageDisplayName(language, translation)}<ChevronDown size={18} aria-hidden="true" />
      </button>}
      {(failed || interfaceFailed) && <p role="alert">{copy.error}</p>}
      {step < 3 ? <footer className={styles.wizardNavigation}>

        <ActionButton className={styles.wizardNext} variant="primary" disabled={saving || languageSaving || interfacePending || interfaceFailed || Boolean(retryLanguageSave) || (step === 1 && !selectedLearning) || (step === 2 && (!translation || (translationOnly && !selectedLearning)))} onClick={advance}>{translationOnly ? copy.confirm : buttons.next}</ActionButton>
      </footer> : <footer className={styles.wizardOffer}>
        <div className={styles.wizardOfferChoices}>
          <ActionButton className={styles.outlinedChoice} disabled={saving} onClick={() => void submit(false)}><PendingLabel pending={pendingTour === false}>{copy.offerNo}</PendingLabel></ActionButton>
          <ActionButton variant="primary" disabled={saving} onClick={() => void submit(true)}><PendingLabel pending={pendingTour === true}>{copy.offerYes}</PendingLabel></ActionButton>
        </div>

      </footer>}

    </div>
    {picker && <WelcomeLanguagePicker language={language} purpose={picker}
      learningCodes={learningOptions.map(item => item.code)}
      savedCode={picker === "learning" ? undefined : initialTranslation ?? translationLanguage}
      excludeCode={translationOnly ? selectedLearning : undefined}
      selectedCode={picker === "learning" ? selectedLearning : translation}
      title={picker === "learning" ? copy.singleTitle : messages.settings.translationLanguage}
      onChoose={item => picker === "learning" ? setLearning(item.code) : setTranslation(item.code)} onClose={() => setPicker(undefined)} />}
  </DialogSurface>;
}
