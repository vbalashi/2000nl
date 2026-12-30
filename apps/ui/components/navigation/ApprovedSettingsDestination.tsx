"use client";
import { AppInstall } from "@/components/system/AppInstall";
import { LegalLinks } from "@/components/legal/LegalLinks";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import { interfaceLanguages } from "@/lib/i18n/registry";

import { useCommercialEnabled } from "@/lib/accessPolicyClient";
import React from "react";
import { useReleaseUpdates } from "@/components/releases/AppReleaseContext";
import { ReleaseDot, ReleaseUpdatesSection } from "@/components/releases/ReleaseUpdates";
import { releaseCopy } from "@/lib/releases/releaseCopy";
import {
  LearningMaterialSettings,
  DictionaryMaterialSettings,
} from "@/components/practice/material/MaterialSettings";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import { Languages, Palette, Keyboard, UserRound, Library, CreditCard, RefreshCw, ChevronDown, Check, Compass, MessageSquare } from "lucide-react";
import { getUiMessages } from "@/lib/uiMessages";
import { TrainingShortcutSettings } from "@/components/training/HotkeyDialog";
import {
  SettingsLayout,
  SettingsPanel,
  SettingsRow,
} from "@/components/practice/settings/SettingsLayout";
import { ApprovedAppearanceSection } from "@/components/practice/ui/ApprovedAppearanceSection";
import { ApprovedTextSizeSection } from "@/components/reading/ApprovedTextSizeSection";
import type { SettingsDestinationProps } from "./SettingsDestination";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import {SegmentedControl} from "@/components/practice/ui/SegmentedControl";
import s from "@/components/practice/settings/settings.module.css";
import {SettingsHelp} from "@/components/practice/settings/SettingsHelp";
import { RemoveDeviceData } from "@/components/practice/settings/RemoveDeviceData";
import { SupportFeedback } from "@/components/feedback/SupportFeedback";
import { SandboxBillingSection } from "./SandboxBillingSection";
const TranslationLanguagePicker = React.lazy(() =>
  import("@/components/practice/settings/TranslationLanguagePicker").then((module) => ({
    default: module.TranslationLanguagePicker,
  })),
);
/** Account preference callbacks remain owned by the production controller. */
export function ApprovedSettingsDestination(props: SettingsDestinationProps) {
  const copy = getUiMessages(props.interfaceLanguage).settings;
  const commercialEnabled = useCommercialEnabled();
  const updates = useReleaseUpdates();
  const [feedbackDirty, setFeedbackDirty] = React.useState(false);
  const sections = [
    ...(props.onboarding ? [{ id: "onboarding" as const, label: props.onboarding.title, Icon: Compass }] : []),
    { id: "languages", label: copy.languages, Icon: Languages },
    { id: "dictionaries", label: copy.dictionaries, Icon: Library },
    { id: "appearance", label: copy.appearance, Icon: Palette },
    { id: "shortcuts", label: copy.shortcuts, Icon: Keyboard },
    { id: "updates", label: releaseCopy(props.interfaceLanguage).about, Icon: RefreshCw, badge: updates?.attention ? <ReleaseDot /> : undefined },
    ...(commercialEnabled ? [{ id: "billing" as const, label: copy.billing, Icon: CreditCard }] : []),
    ...(props.userId ? [{ id: "feedback" as const, label: getUiMessages(props.interfaceLanguage).supportFeedback.title, Icon: MessageSquare }] : []),
    { id: "account", label: copy.account, Icon: UserRound },
  ] as const;
  const [interfaceAnchor, setInterfaceAnchor] = React.useState<HTMLButtonElement | null>(null);
  const closeInterfaceMenu = React.useCallback(() => {
    setInterfaceAnchor(anchor => { anchor?.focus(); return null; });
  }, []);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [secondaryPickerOpen, setSecondaryPickerOpen] = React.useState(false);
  const [rememberedSecondary, setRememberedSecondary] = React.useState<string | null>(props.secondaryTranslationLanguage && props.secondaryTranslationLanguage !== "off" ? props.secondaryTranslationLanguage : null);
  React.useEffect(() => { if (props.secondaryTranslationLanguage && props.secondaryTranslationLanguage !== "off") setRememberedSecondary(props.secondaryTranslationLanguage); }, [props.secondaryTranslationLanguage]);
  const secondaryOff = !props.translationLanguage || props.translationLanguage === "off" || !props.secondaryTranslationLanguage || props.secondaryTranslationLanguage === "off";
  React.useEffect(() => {
    if (!props.open) { setInterfaceAnchor(null); setPickerOpen(false); setSecondaryPickerOpen(false); }
  }, [props.open]);
  const [rememberedTranslation,setRememberedTranslation]=React.useState<string | null>(props.translationLanguage && props.translationLanguage!=="off" ? props.translationLanguage : null);
  React.useEffect(()=>{if(props.translationLanguage && props.translationLanguage!=="off")setRememberedTranslation(props.translationLanguage);},[props.translationLanguage]);
  const translationOff =
    !props.translationLanguage || props.translationLanguage === "off";
  return (
    <SettingsLayout
      active={props.open}
      language={props.interfaceLanguage}
      items={[...sections]}
      onExit={props.onExit}
      initialSection={props.initialSection === "billing" && !commercialEnabled ? undefined : props.initialSection}
      retainSection={props.userId ? "feedback" : undefined}
      sectionRequest={props.feedbackDraft}
      onSectionChange={props.onSectionChange}
    >
      {(section, visible) => {
        if (section === "feedback" && props.userId) return <SupportFeedback key={props.userId} onDirtyChange={setFeedbackDirty} visible={visible} language={props.interfaceLanguage} userId={props.userId} email={props.userEmail} origin={props.feedbackOrigin} draft={props.feedbackDraft} onCancel={props.onCancelFeedback} />;
        if (section === "onboarding") return props.onboarding?.content;
        if (section === "updates") return <><ReleaseUpdatesSection language={props.interfaceLanguage} visible={visible} /><AppInstall language={props.interfaceLanguage} /><LegalLinks /></>;
        if (section === "languages")
          return (
            <>
              <SettingsPanel title={copy.languages}>
                <SettingsRow title={copy.interfaceLanguage}>
                  <button type="button" className={s.select} data-onboarding="interface" disabled={props.languageSaving} aria-label={copy.interfaceLanguage}
                    aria-haspopup="menu" aria-expanded={Boolean(interfaceAnchor)}
                    onClick={event => setInterfaceAnchor(event.currentTarget)}>
                    {interfaceLanguages.find(item => item.code === props.interfaceLanguage)?.name}
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                  {interfaceAnchor && <ActionMenu anchor={interfaceAnchor} title={copy.interfaceLanguage}
                    language={props.interfaceLanguage} onClose={closeInterfaceMenu}
                    items={interfaceLanguages.map(item => ({ id:item.code,label:item.name,
                      icon:item.code === props.interfaceLanguage ? <Check size={14} aria-hidden="true"/> : undefined,
                      onSelect:() => { closeInterfaceMenu(); void props.onInterfaceLanguageChange(item.code); },
                    }))}/>}
                </SettingsRow>
                {props.retryLanguageSave && <p role="alert">
                  {getUiMessages(props.interfaceLanguage).materialPreferences.saveError}{" "}
                  <button type="button" onClick={props.retryLanguageSave}>{getUiMessages(props.interfaceLanguage).materialPreferences.retry}</button>
                </p>}
                <SettingsRow
                  title={<span className={s.helpLabel}>{copy.translationLanguage}<SettingsHelp label={copy.translationLanguage} text={copy.translationAttribution} /></span>}
                >
                  <div data-onboarding="translation"><SegmentedControl standard label={copy.translationLanguage}>
                    <button type="button" aria-pressed={translationOff} onClick={()=>props.onTranslationLanguageChange(null)}>{copy.off}</button>
                    <button type="button" aria-pressed={!translationOff} onClick={()=>rememberedTranslation ? props.onTranslationLanguageChange(rememberedTranslation) : setPickerOpen(true)}>
                      {rememberedTranslation ? languageDisplayName(props.interfaceLanguage,rememberedTranslation) : copy.chooseLanguage}
                    </button>
                    <button type="button" aria-label={copy.translationLanguage} aria-haspopup="dialog" aria-expanded={pickerOpen} onClick={()=>setPickerOpen(true)}><ChevronDown size={14} aria-hidden="true"/></button>
                  </SegmentedControl></div>
                </SettingsRow>
                <SettingsRow title={copy.secondaryTranslationLanguage}>
                  <SegmentedControl standard label={copy.secondaryTranslationLanguage}>
                    <button type="button" disabled={translationOff} aria-pressed={secondaryOff} onClick={() => props.onSecondaryTranslationLanguageChange?.(null)}>{copy.off}</button>
                    <button type="button" disabled={translationOff} aria-pressed={!secondaryOff} onClick={() => rememberedSecondary ? props.onSecondaryTranslationLanguageChange?.(rememberedSecondary) : setSecondaryPickerOpen(true)}>{rememberedSecondary ? languageDisplayName(props.interfaceLanguage, rememberedSecondary) : copy.chooseLanguage}</button>
                    <button type="button" disabled={translationOff} aria-label={copy.secondaryTranslationLanguage} aria-haspopup="dialog" aria-expanded={secondaryPickerOpen} onClick={() => setSecondaryPickerOpen(true)}><ChevronDown size={14} aria-hidden="true"/></button>
                  </SegmentedControl>
                </SettingsRow>
              </SettingsPanel>
              {secondaryPickerOpen && !translationOff && <React.Suspense fallback={<DelayedReadNotice><p className="sr-only" role="status">{getUiMessages(props.interfaceLanguage).languagePicker.loading}</p></DelayedReadNotice>}><TranslationLanguagePicker title={copy.secondaryTranslationLanguage} language={props.interfaceLanguage} selectedCode={secondaryOff ? null : props.secondaryTranslationLanguage} onChoose={item => {setRememberedSecondary(item.code);props.onSecondaryTranslationLanguageChange?.(item.code);}} onClose={() => setSecondaryPickerOpen(false)}/></React.Suspense>}
              <LearningMaterialSettings language={props.interfaceLanguage} />
              {pickerOpen && (
                <React.Suspense
                  fallback={
                    <DelayedReadNotice><p className="sr-only" role="status">
                      {
                        getUiMessages(props.interfaceLanguage).languagePicker
                          .loading
                      }
                    </p></DelayedReadNotice>
                  }
                >
                  <TranslationLanguagePicker
                    title={copy.translationLanguage}
                    language={props.interfaceLanguage}
                    selectedCode={
                      translationOff ? null : props.translationLanguage
                    }
                    onChoose={(item) =>
                      {setRememberedTranslation(item.code);props.onTranslationLanguageChange(item.code);}
                    }
                    onClose={() => setPickerOpen(false)}
                  />
                </React.Suspense>
              )}
            </>
          );
        if (section === "dictionaries")
          return (
            <DictionaryMaterialSettings language={props.interfaceLanguage} />
          );
        if (section === "appearance")
          return (
            <>
              <div data-onboarding="appearance"><ApprovedAppearanceSection
                language={props.interfaceLanguage}
                mode={props.themePreference}
                onModeChange={props.onThemeChange}
                embedded
              /></div>
              <ApprovedTextSizeSection
                language={props.interfaceLanguage}
                embedded
              />
            </>
          );
        if (section === "billing")
          return commercialEnabled && visible && <SandboxBillingSection language={props.interfaceLanguage} userId={props.userId}
            offerOpen={Boolean(props.premiumOfferOpen)} onExplorePlans={props.onExplorePremium} />;
        if (section === "shortcuts")
          return (
            <SettingsPanel title={copy.trainingShortcuts}>
              <TrainingShortcutSettings language={props.interfaceLanguage} />
            </SettingsPanel>
          );
        return (
          <SettingsPanel title={copy.account}>
            <SettingsRow title={copy.profile} className={s.accountRow}>
              <p className={s.email}>{props.userEmail}</p>
            </SettingsRow>
            <SettingsRow title={copy.signOut} className={s.accountRow}>
              <button
                type="button"
                className={s.signOut}
                onClick={() => void props.onSignOut()}
              >
                {copy.signOut}
              </button>
            </SettingsRow>
            {props.userId && <RemoveDeviceData key={props.userId} userId={props.userId}
              language={props.interfaceLanguage} onSignOut={props.onSignOut}
              unsaved={feedbackDirty || Boolean(props.languageSaving || props.retryLanguageSave)} />}
          </SettingsPanel>
        );
      }}
    </SettingsLayout>
  );
}
