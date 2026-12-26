"use client";

import { useJourney } from "@/lib/analytics/JourneyProvider";

import React from "react";
import Image from "next/image";
import { ChevronDown, X } from "lucide-react";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { CardTranslationLanguagesProvider } from "@/components/practice/article/AdditionalCardTranslation";
import { TrainingSenseCardStage } from "@/components/training/v2/TrainingSenseCardStage";
import { TrainingSessionChrome } from "@/components/training/v2/TrainingSessionChrome";
import { TrainingSessionProgress } from "@/components/training/v2/TrainingSessionProgress";
import { TrainingSessionV2Layout } from "@/components/training/v2/TrainingSessionV2Layout";
import { localizePlatformSemanticTerm } from "@/lib/platform/projections/platformV2SenseContent";
import type { TrainingSenseCardModel } from "@/components/training/v2/trainingSenseCardModel";
import layout from "@/components/training/v2/TrainingSessionLayout.module.css";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import styles from "@/components/auth/AccessCard.module.css";
import {
  hasGuestTranslationPrompted,
  markGuestTranslationPrompted,
  readGuestTranslationLanguage,
  saveGuestTranslationLanguage,
} from "@/lib/guest/translationPreference";
import { systemSuggestedTranslationLanguage } from "@/lib/onboarding/systemLanguageDefaults";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { TranslationFailure } from "@/components/practice/article/TranslationFeedback";
import { GuestTranslationDialog, guestLanguage, guestTranslationLanguageLabel } from "./GuestTranslationDialog";
import { useGuestCardMedia } from "./useGuestCardMedia";
import mediaStyles from "./guestCardMedia.module.css";
import { plan, type Topic, type Word } from "./CollectionTraining";

function publishedWord(card: Word, translation?: {word: string | null; definition: string | null; example: string | null}): TrainingSenseCardModel {
  const node = (kind: "definition" | "example", text: string) => ({
    contentNodeId: kind, kind, text, translation: translation?.[kind] ?? undefined, parentContentNodeId: null, children: [],
  });
  return {
    entryId: card.id,
    headword: card.word,
    entryTranslation: translation?.word ?? undefined,
    definitions: [node("definition", card.definition)],
    examples: card.example ? [node("example", card.example)] : [],
    repeatCount: 0,
    isKnown: false,
    reviewCapabilities: [],
  };
}

export function TopicHeader({ topic, close, busy }: {
  topic: Topic; close?: () => void; busy?: boolean;
}) {
  const language = useInterfaceLanguage();
  const presentation = plan(topic);
  if (close) return (
    <TrainingSessionChrome
      interfaceLanguage={language} scenario="understanding" mode="word-to-definition"
      cardFilter="new" sessionName={topic.title} approvedPresentation
      presentation={presentation} onClose={close} disabled={busy}
    />
  );
  return (
    <header className="min-h-[68px] pt-4 font-medium">
      <div className="truncate" title={topic.title}>{topic.title}</div>
      {presentation.total > 0 && (
        <TrainingSessionProgress presentation={presentation} language={language} variant="dots" />
      )}
    </header>
  );
}

function dismissOnEscape(event: React.KeyboardEvent, dismiss: () => void) {
  if (event.key !== "Escape" || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return;
  event.preventDefault();
  dismiss();
}

export function SaveProgress({ topic, skip, login, signedIn, busy = false }: {
  signedIn?: boolean; busy?: boolean; topic: Topic; skip: () => void; login: () => void;
}) {
  const { common, ui, features: { guestCollection: copy, libraryOrganization } } =
    getInterfaceCatalog(useInterfaceLanguage());
  const heading = React.useId();
  const prompt = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => { prompt.current?.focus({ preventScroll: true }); }, []);
  return (
    <main className={`${theme.theme} ${styles.page}`} data-colour-mode="app"
      onKeyDown={event => { if (!busy) dismissOnEscape(event, skip); }}>
      <div className={styles.wrap}>
        <TopicHeader topic={topic} />
        <section ref={prompt} tabIndex={-1} aria-labelledby={heading} aria-busy={busy}
          className={`${styles.card} ${styles.prompt} outline-none`}>
          <button type="button" className={styles.close} aria-label={common.close} onClick={skip} disabled={busy}>
            <X size={18} aria-hidden="true" />
          </button>
          <Image alt="" src={topic.art || "/icons/learning-cards.svg"} width={120} height={120} unoptimized />
          <h1 id={heading}>{copy.prompt}</h1>
          {!signedIn && <p>{copy.explanation}</p>}
          <button type="button" className={styles.primary} onClick={login} disabled={busy}>
            {signedIn ? libraryOrganization.save : copy.save}
          </button>
          <button type="button" onClick={skip} disabled={busy}>
            {signedIn ? ui.builder.cancel : copy.skip}
          </button>
        </section>
      </div>
    </main>
  );
}

type CollectionWordProps = {
  topic: Topic; card: Word; revealed: boolean; busy: boolean; close: () => void; advance: () => void;
};

export function CollectionWord(props: CollectionWordProps) {
  const [preferredLanguage, setPreferredLanguage] = React.useState<string>();
  const [preferenceReady, setPreferenceReady] = React.useState(false);
  const [prompted, setPrompted] = React.useState(false);
  React.useEffect(() => {
    setPreferredLanguage(readGuestTranslationLanguage() ?? undefined);
    setPreferenceReady(true);
  }, []);
  return <CollectionCard key={JSON.stringify([props.topic.slug, props.card.id])} {...props}
    preferredLanguage={preferredLanguage} preferenceReady={preferenceReady}
    prompted={prompted} onPromptHandled={setPrompted}
    onChooseLanguage={code => {
      saveGuestTranslationLanguage(code);
      setPreferredLanguage(code);
    }} />;
}

function CollectionCard({ topic, card, revealed, busy, close, advance, preferredLanguage, preferenceReady,
  prompted, onPromptHandled, onChooseLanguage }: CollectionWordProps & {
  preferredLanguage?: string;
  preferenceReady: boolean;
  prompted: boolean;
  onPromptHandled: (handled: boolean) => void;
  onChooseLanguage: (code: string) => void;
}) {
  const language = useInterfaceLanguage();
  const { ui, features: { guestCollection: copy } } = getInterfaceCatalog(language);
  const journey = useJourney();
  const media = useGuestCardMedia(topic.slug, card.id);
  const [picker, setPicker] = React.useState<{ view: "confirm" | "list"; selected?: string }>();
  const [showTranslation, setShowTranslation] = React.useState(true);
  const sourceLanguage = guestLanguage(topic.language) ?? topic.language;
  const preferred = preferredLanguage === sourceLanguage ? undefined : preferredLanguage;
  const active = revealed && showTranslation ? preferred : undefined;
  const { activeLanguage, showTranslation: requestTranslation } = media;

  const prompt = React.useCallback(() => {
    const suggestion = systemSuggestedTranslationLanguage(navigator.languages.length ? navigator.languages : [navigator.language], sourceLanguage);
    setPicker(suggestion ? { view: "confirm", selected: suggestion } : { view: "list" });
  }, [sourceLanguage]);

  React.useEffect(() => {
    if (!preferenceReady || busy || preferred || prompted || hasGuestTranslationPrompted()) return;
    onPromptHandled(true);
    markGuestTranslationPrompted();
    prompt();
  }, [preferenceReady, busy, preferred, prompted, onPromptHandled, prompt]);

  React.useEffect(() => {
    if (active && active !== activeLanguage) requestTranslation(active);
  }, [active, activeLanguage, requestTranslation]);

  const languageAction = preferred ? (
    <button type="button" className={mediaStyles.language} data-testid="guest-translation-language"
      aria-label={`${copy.chooseTranslationLanguage} · ${guestTranslationLanguageLabel(language, preferred)}`}
      aria-haspopup="dialog" disabled={busy || !preferenceReady}
      onClick={() => setPicker({ view: "list", selected: preferred })}>
      <bdi>{preferred}</bdi>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  ) : null;

  const status = active && activeLanguage === active ? media.translationStatus : undefined;
  const feedback = status === "unavailable" ? (
    <p className={mediaStyles.feedback} role="status">{copy.translationUnavailable}</p>
  ) : status === "failed" && active ? (
    <TranslationFailure language={language} onRetry={() => requestTranslation(active)} />
  ) : null;
  const model = publishedWord(card, active && activeLanguage === active ? media.translation : undefined);
  model.partOfSpeech = localizePlatformSemanticTerm(media.partOfSpeech, language) || undefined;
  model.illustration = media.illustration;
  return (
    <div role="region" aria-label={ui.navigation.training} aria-busy={busy}
      data-training-session-layout="v2" data-colour-mode="app"
      className={`${theme.theme} ${layout.viewport} ${layout.viewportApproved} ${mediaStyles.mediaRegion} flex h-full min-h-0 flex-col overflow-hidden font-sense-sans`}
      onKeyDown={event => { if (!busy) dismissOnEscape(event, close); }}>
      <TrainingSessionV2Layout phase="ready" approvedPresentation footer={null}
        chrome={<TopicHeader topic={topic} close={close} busy={busy} />}>
        {/* A public card ID must never be used as an account translation target. */}
        <CardTranslationLanguagesProvider primary={null} secondary={null}>
          <TrainingSenseCardStage
            key={card.id}
            model={model}
            guestMedia={{
              headerActions: languageAction,
              feedback,
              audioFeedback: media.audioFailed ? <p className={mediaStyles.feedback} role="status">{copy.audioUnavailable}</p> : null,
              translationVisible: Boolean(active),
              translationPending: Boolean(active && (!status || status === "pending")),
              translationLabel: active ? copy.hideTranslation : preferred ? copy.showTranslation : copy.translate,
              onToggleTranslation: () => {
                journey.click("translation");
                if (preferred) setShowTranslation(show => !show);
                else prompt();
              },
              onPlayAudio: () => { journey.click("audio"); return media.playAudio(); },
            }}
            translationLanguage={active}
            interfaceLanguage={language}
            contentLanguage={topic.language}
            mode="word-to-definition"
            focusOnMount
            busy={busy || Boolean(picker)}
            side={revealed ? "answer" : "face"}
            onSideChange={advance}
            onGuestLearn={advance}
            onAction={() => { /* Guest publications have no account capabilities. */ }}
          />
        </CardTranslationLanguagesProvider>
      </TrainingSessionV2Layout>
      {picker && (
        <GuestTranslationDialog language={language} sourceLanguage={sourceLanguage}
          initialView={picker.view} initialLanguage={picker.selected} onDismiss={() => setPicker(undefined)}
          onChoose={code => {
            onChooseLanguage(code);
            setShowTranslation(true);
            setPicker(undefined);
          }} />
      )}
    </div>
  );
}
