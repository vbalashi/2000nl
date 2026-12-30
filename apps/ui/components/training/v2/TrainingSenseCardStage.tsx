"use client";
import { localizedField } from "@/lib/i18n/catalog";

import type { CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import { TrainingAnswerTranslationProvider } from "./TrainingAnswerTranslation";
import { hasTrainingCardTranslation as hasTranslation } from "@/lib/training/exerciseCardPresentation";
import { selectTrainingReversePrompt } from "@/lib/training/trainingReversePrompt";

import {useAdditionalTranslationLanguage} from "@/components/practice/article/AdditionalCardTranslation";
import React from "react";
import {type TranslationPreparationState} from "@/components/practice/article/TranslationFeedback";
import { ExerciseReading } from "./ExerciseReading";
import { IllustratedMeaningCard, type GuestMeaningCardMedia } from "./IllustratedMeaningCard";
import { Check, Volume2 } from "lucide-react";
import { ratingHotkeys } from "../trainingHotkeys";
import { TrainingShortcutLabel, useTrainingCardShortcuts, useTrainingShortcut } from "../TrainingShortcutContext";
import { useTrainingMediaOnPresentation, type TrainingAudioAction } from "../TrainingMediaPins";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { TrainingMode } from "@/lib/types";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { senseCardQuietAction } from "../SenseCardChrome";
import approvedCard from "../approvedTrainingCard.module.css";
import { RatingControls, type Rating } from "@/components/practice/RatingControls";
import { useCardVerticalSwipe } from "@/components/practice/ui/useTranslationSwipe";
import { useTrainingPromptReveal } from "@/components/practice/ui/useTrainingPromptReveal";
import {
  TrainingCardAnswerHeader as EntityHeader,
  TrainingCardAnswerBody as AnswerBody,
  TrainingCardFace,
  TrainingCardShell,
  TrainingCardSecondaryActions as SecondaryActionRow,
  TrainingCardFaceControls,
  TrainingCardIconButton as IconButton,
  trainingStageClassName,
} from "./TrainingCardTemplates";
import type { PlatformSenseCardCapabilityV2 } from "../../../../../packages/shared/types/platformV2";
import type { ExactLexicalRelationTarget } from "@/components/practice/article/ArticleLexicalDetails";
import type { TrainingSenseCardModel } from "./trainingSenseCardModel";
import type { WordContextPrompt } from "@/lib/training/wordContextPrompt";

type Props = {
  currentCard?: CurrentTrainingCardContext;
  model: TrainingSenseCardModel;
  contextPrompt?: WordContextPrompt;
  onHintOpened?: () => void;
  mode: TrainingMode;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  translationLanguage?: string;
  translationState?: TranslationPreparationState;
  onRetryTranslation?: () => void;
  busy?: boolean;
  mediaIdentity?: string;
  mediaReady?: boolean;
  focusOnMount?: boolean;
  restoringChoice?: boolean;
  onPlayAudio?: TrainingAudioAction;
  onOpenDetails?: () => void;
  onFollowLexicalRelation?: (target: ExactLexicalRelationTarget) => void;
  reportAction?: React.ReactNode;
  exclusionAction?: React.ReactNode;
  side: "face" | "answer";
  onSideChange: (side: "face" | "answer") => void;
  /** Public text can be learned through the trial without a platform card target. */
  onGuestLearn?: () => void;
  guestMedia?: GuestMeaningCardMedia;
  onAction: (capability: PlatformSenseCardCapabilityV2) => void;
};

export function TrainingSenseCardStage({
  currentCard,
  model,
  contextPrompt,
  onHintOpened,
  mode,
  interfaceLanguage,
  contentLanguage,
  translationLanguage,
  translationState = null,
  onRetryTranslation,
  busy = false,
  mediaIdentity = model.entryId,
  mediaReady = true,
  focusOnMount = false,
  restoringChoice = false,
  onPlayAudio,
  onOpenDetails,
  onFollowLexicalRelation,
  reportAction,
  exclusionAction,
  side,
  onSideChange,
  onGuestLearn,
  guestMedia,
  onAction,
}: Props) {
  const additionalLanguage = useAdditionalTranslationLanguage(contentLanguage);
  const answerVisible = side === "answer";
  const [hintVisible, setHintVisible] = React.useState(false);
  const toggleHint = React.useCallback(() => {
    if (!hintVisible) onHintOpened?.();
    setHintVisible(!hintVisible);
  }, [hintVisible, onHintOpened]);
  const wordInContext = Boolean(contextPrompt);
  const recall = contextPrompt && mode === "definition-to-word";

  const stageRef = React.useRef<HTMLElement>(null);
  const primaryAnswerActionRef = React.useRef<HTMLButtonElement>(null);
  const showAnswerRef = React.useRef<HTMLButtonElement>(null);
  const previousAnswerVisibleRef = React.useRef(answerVisible);
  const shortcutRevealEntry = React.useRef<string | null>(null);
  const [announcement, setAnnouncement] = React.useState("");
  const t = React.useCallback(
    (key: string) => platformV2Message(interfaceLanguage, key),
    [interfaceLanguage],
  );
  const reversePrompt = selectTrainingReversePrompt([
    ...model.definitions,
    ...model.examples,
  ]);
  const meaningCard = !wordInContext && (mode === "definition-to-word" || mode === "word-to-definition");
  const example = model.meaningExamples
    ? model.meaningExamples[0]
    : model.examples.find(node => node.kind === "example")
      ?? reversePrompt?.children.find(node => node.kind === "example");
  const reverseFace = Boolean(meaningCard && mode === "definition-to-word" && !answerVisible);
  // A prepared translation may arrive after reveal. A manual choice takes
  // precedence for the remaining lifetime of this card, including refreshes.
  const [translationChoice, setTranslationChoice] = React.useState<boolean>();
  const translationVisible = translationChoice ?? (wordInContext || Boolean(meaningCard && model.entryTranslation));
  const hint = meaningCard ? undefined : contextPrompt
    ? reversePrompt?.kind === "definition" ? reversePrompt : undefined
    : model.examples[0];
  const selectedExample = contextPrompt
    ? model.examples.find((item) => item.contentNodeId === contextPrompt.contentNodeId)
    : undefined;
  const answerModel = contextPrompt
    ? {
        ...model,
        entryTranslation: contextPrompt.recallTarget?.trim() || model.entryTranslation,
        examples: [{
          ...selectedExample,
          contentNodeId: contextPrompt.contentNodeId,
          parentContentNodeId: selectedExample?.parentContentNodeId ?? null,
          kind: "example" as const,
          text: contextPrompt.sourceText,
          translation: contextPrompt.text,
          children: selectedExample?.children ?? [],
        }],
      }
    : model;
  const hasDisplayTranslation = hasTranslation(answerModel);
  const translationActionAvailable = Boolean(
    model.requestTranslationCapability,
  );
  const contextTarget = contextPrompt ? (contextPrompt.recallTarget?.trim() || model.entryTranslation?.trim()) : undefined;
  const contextTargets = contextTarget ? [contextTarget, ...(model.entryTranslationAlternatives ?? [])].map(value => value.trim()).filter((value,index,all) => value && all.indexOf(value) === index) : [];
  const listeningMode = mode === "listen-recognize";
  const { capture, moving } = useTrainingPromptReveal({ root: stageRef, revealed: answerVisible,
    enabled: !listeningMode && !meaningCard && !recall, identity: model.entryId });
  const revealAnswer = React.useCallback(() => { capture(); onSideChange("answer"); }, [capture, onSideChange]);
  function revealWithShortcut() {
    shortcutRevealEntry.current = model.entryId;
    stageRef.current?.focus({ preventScroll: true });
    revealAnswer();
  }
  const missingTranslation = !model.entryTranslation || Boolean(example && !example.translation);
  const showTranslation = React.useCallback(() => {
    setTranslationChoice(true);
    if (model.requestTranslationCapability && (!meaningCard || missingTranslation)) {
      onAction(model.requestTranslationCapability);
    }
  }, [model.requestTranslationCapability, missingTranslation, onAction, meaningCard]);
  const toggleTranslation = React.useCallback(() => {
    if (busy || moving) return;
    if (translationVisible) setTranslationChoice(false);
    else showTranslation();
  }, [busy, moving, showTranslation, translationVisible]);
  const translationAvailable = guestMedia ? false : meaningCard && onOpenDetails
    ? Boolean(model.entryTranslation || example?.translation || translationActionAvailable || additionalLanguage)
    : hasDisplayTranslation || translationActionAvailable || Boolean(additionalLanguage);
  const playCardAudio = guestMedia?.onPlayAudio ?? (model.audioCapability ? onPlayAudio : undefined);
  const toggleCardTranslation = guestMedia?.onToggleTranslation ?? (translationAvailable ? toggleTranslation : undefined);
  useCardVerticalSwipe({
    root: stageRef,
    audioEnabled: !reverseFace && !busy && !moving && Boolean(playCardAudio),
    onPlayAudio: playCardAudio,
    enabled: answerVisible && !busy && !moving && Boolean(toggleCardTranslation),
    onToggle: toggleCardTranslation ?? toggleTranslation,
  });

  React.useEffect(() => {
    if (!focusOnMount || restoringChoice) return;
    window.requestAnimationFrame(() => stageRef.current?.focus());
  }, [focusOnMount, restoringChoice]);

  React.useEffect(() => {
    setHintVisible(false);
  }, [model.entryId, mode, wordInContext]);
  React.useEffect(() => {
    setTranslationChoice(undefined);
  }, [model.entryId, mode, wordInContext, translationLanguage]);
  useTrainingMediaOnPresentation({
    identity: mediaIdentity,
    side,
    ready: mediaReady && !busy && !moving,
    onPlayAudio: answerVisible || mode === "word-to-definition" ? onPlayAudio : undefined,
    onShowTranslation: translationAvailable ? () => { if (!translationVisible) showTranslation(); } : undefined,
  });

  React.useEffect(() => {
    if (previousAnswerVisibleRef.current === answerVisible) return;
    previousAnswerVisibleRef.current = answerVisible;
    setAnnouncement(
      t(
        answerVisible ? "senseCard.answer.revealed" : "senseCard.answer.hidden",
      ),
    );
    if (!answerVisible) {
      shortcutRevealEntry.current = null;
      window.requestAnimationFrame(() => showAnswerRef.current?.focus());
    }
  }, [answerVisible, t]);
  React.useEffect(() => {
    if (answerVisible && !moving && !restoringChoice && shortcutRevealEntry.current !== model.entryId) {
      primaryAnswerActionRef.current?.focus();
    }
  }, [answerVisible, model.entryId, moving, restoringChoice]);

  const reviewCapabilities = getReviewCapabilities(model, mode);
  const learnCapability = model.isKnown && model.undoKnownCapability ? undefined : model.learnCapability;
  const learn = learnCapability ? () => onAction(learnCapability) : onGuestLearn;
  const reviewShortcuts = Object.fromEntries(reviewCapabilities.map(capability => [
    ratingHotkeys[reviewRating[capability.reviewResult]], () => onAction(capability),
  ]));
  const pressFeedback = useTrainingCardShortcuts(stageRef, busy ? {} : {
    ...(answerVisible && !learn && !(model.isKnown && model.undoKnownCapability) ? reviewShortcuts : {}),
    ...(!moving && {
      answer: !answerVisible ? revealWithShortcut : undefined,
      learn: answerVisible ? learn : undefined,
      hint: !answerVisible && !listeningMode && hint ? toggleHint : undefined,
      audio: !reverseFace ? playCardAudio : undefined,
      translation: answerVisible ? toggleCardTranslation : undefined,
    }),
  });

  return (
    <section
      ref={stageRef}
      {...pressFeedback}
      data-training-shortcut-card
      tabIndex={-1}
      aria-label={t("senseCard.training.cardChanged")}
      data-testid="training-sense-card-stage"
      data-side={answerVisible ? "answer" : "face"}
      data-reveal-moving={moving ? "true" : undefined}
      data-visual-spec={"training-approved-v1"}
      className={trainingStageClassName()}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
      <TrainingAnswerTranslationProvider currentCard={currentCard} entryId={model.entryId} contentLanguage={contentLanguage}>
      <TrainingCardShell illustrated={meaningCard || recall} answerVisible={answerVisible} contentLabel={t("senseCard.training.content")} scrollMoreLabel={t("senseCard.scroll.more")} onReachEnd={() => primaryAnswerActionRef.current?.focus()}>
        {wordInContext && !answerVisible && mode === "word-to-definition" && (
          <div className="absolute right-[18px] top-[18px] z-20">
            <IconButton label={t("senseCard.audio.play")} shortcut="audio" pin="faceAudio"
              disabled={busy || moving || !model.audioCapability || !onPlayAudio} onClick={() => onPlayAudio?.()}>
              <Volume2 aria-hidden="true" className="h-5 w-5" />
            </IconButton>
          </div>
        )}
        {recall ? (
          <ExerciseReading key={contextPrompt.contentNodeId} context={contextPrompt} targets={contextTargets} model={answerModel}
            translationPending={translationState === "pending"}
            translationFailed={translationState === "failed"}
            onRetryTranslation={onRetryTranslation}
            scene={model.illustration} language={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage}
            revealed={answerVisible} hint={hintVisible ? hint?.text : undefined} busy={busy} translationVisible={translationVisible}
            onTranslation={translationAvailable ? toggleTranslation : undefined}
            onAudio={model.audioCapability && onPlayAudio ? () => onPlayAudio() : undefined} onDetails={onOpenDetails}/>
        ) : meaningCard ? (
          <IllustratedMeaningCard
            key={JSON.stringify([model.entryId, mode])}
            model={model}
            showToolbar={!onGuestLearn}
            guestMedia={guestMedia}
            reverse={mode === "definition-to-word"}
            answerVisible={answerVisible}
            interfaceLanguage={interfaceLanguage}
            prompt={reversePrompt?.kind === "definition" || mode === "definition-to-word" ? reversePrompt : undefined}
            example={example}
            onReachEnd={() => primaryAnswerActionRef.current?.focus()}
            onFollowLexicalRelation={onFollowLexicalRelation}
            contentLanguage={contentLanguage}
            scene={reversePrompt?.kind === "definition" ? model.illustration : undefined}
            translationLanguage={translationLanguage}
            translationVisible={translationVisible}
            translationPending={translationState === "pending"}
            translationFailed={translationState === "failed"}
            onRetryTranslation={onRetryTranslation}
            onToggleTranslation={answerVisible && translationAvailable ? toggleTranslation : undefined}
            onPlayAudio={!reverseFace && model.audioCapability ? onPlayAudio : undefined}
            onOpenDetails={answerVisible ? onOpenDetails : undefined}
            fullArticleAvailable={Boolean(onOpenDetails && reversePrompt?.kind === "definition")}
            busy={busy}
          />
        ) : answerVisible ? (
          <>
            <EntityHeader
              interfaceLanguage={interfaceLanguage}
              model={answerModel}
              translationLanguage={translationLanguage}
              translationVisible={translationVisible}
              translationPending={translationState === "pending"}
              translationFailed={translationState === "failed"}
              onRetryTranslation={onRetryTranslation}
              contentLanguage={contentLanguage} translationAvailable={translationAvailable}
              translationLabel={t(translationAvailable ? "senseCard.translation.request" : "senseCard.translation.disabled")}
              audioLabel={t("senseCard.audio.play")}
              busy={busy || moving}
              moreLabel={t("senseCard.wordDetails.open")}
              onPlayAudio={onPlayAudio}
              onToggleTranslation={toggleTranslation}
              onOpenDetails={onOpenDetails}
            />
            <AnswerBody
              contentLanguage={contentLanguage}
              translationLanguage={translationLanguage}
              model={answerModel}
              translationVisible={translationVisible}
              translationPending={translationState === "pending"}
              translationFailed={translationState === "failed"}
              onRetryTranslation={onRetryTranslation}
              interfaceLanguage={interfaceLanguage}
              onFollowLexicalRelation={onFollowLexicalRelation}
              onReachEnd={() => primaryAnswerActionRef.current?.focus()}
            />
          </>
        ) : mode === "listen-recognize" ? (
          <ListeningFaceBody
            mode={mode}
            interfaceLanguage={interfaceLanguage}
            onPlayAudio={onPlayAudio}
            busy={busy || moving}
            contentLabel={t("senseCard.training.content")}
          />
        ) : (
          <TrainingCardFace
            meaning={model.meaning}
            interfaceLanguage={interfaceLanguage}
            scrollMoreLabel={t("senseCard.scroll.more")}
            prompt={
              mode === "definition-to-word"
                ? { kind: "explanation", text: contextPrompt?.text ?? reversePrompt?.text ?? "" }
                : {
                    kind: "expression",
                    text: model.headword,
                    plainText: model.plainHeadword,
                    article: model.article,
                  }
            }
            hint={hint}
            hintVisible={hintVisible}
            label={contextPrompt ? (contextTarget ? localizedField("sensePrompt", "wordFor") : localizedField("sensePrompt", "wordInSentence"))[interfaceLanguage] : undefined}
            partOfSpeech={mode === "definition-to-word" || mode === "word-to-definition" ? model.partOfSpeech : undefined}
            recallTarget={contextTargets.length ? contextTargets.join(" · ") : undefined}
            contextLabel={contextPrompt ? localizedField("sensePrompt", "context")[interfaceLanguage] : undefined}
            hintLabel={contextPrompt ? t("senseCard.sections.definition") : t("senseCard.hint.example")}
            contentLabel={t("senseCard.training.content")}
          />
        )}
      </TrainingCardShell>
      </TrainingAnswerTranslationProvider>

      <footer
        data-testid="training-sense-card-dock"
        className={`shrink-0 ${
          answerVisible
            ? model.reviewCapabilities.length
              ? "min-h-[78px]"
              : "min-h-[76px]"
            : reportAction || exclusionAction || model.markKnownCapability || onGuestLearn
              ? "min-h-[76px]"
              : "h-11 min-h-11"
        }`}
      >
        {answerVisible ? (
          <AnswerDock
            model={model}
            mode={mode}
            busy={busy || moving}
            ratingBusy={busy}
            interfaceLanguage={interfaceLanguage}
            primaryActionRef={primaryAnswerActionRef}
            learn={learn}
            onAction={onAction}
            reportAction={reportAction}
            exclusionAction={exclusionAction}
          />
        ) : (
          <FaceDock
            model={model}
            busy={busy}
            interfaceLanguage={interfaceLanguage}
            hintAvailable={!meaningCard && !listeningMode && Boolean(hint)}
            hintVisible={hintVisible}
            showHintLabel={t("senseCard.hint.show")}
            hideHintLabel={t("senseCard.hint.hide")}
            showAnswerLabel={t("senseCard.answer.show")}
            onToggleHint={toggleHint}
            onShowAnswer={revealAnswer}
            showAnswerRef={showAnswerRef}
            onAction={onAction}
            reportAction={reportAction}
            exclusionAction={exclusionAction}
          />
        )}
      </footer>
    </section>
  );
}

function ListeningFaceBody({
  mode,
  interfaceLanguage,
  onPlayAudio,
  busy,
  contentLabel,
}: {
  mode: "listen-recognize";
  interfaceLanguage: OnboardingLanguage;
  onPlayAudio?: () => void;
  busy: boolean;
  contentLabel: string;
}) {
  const t = (key: string) => platformV2Message(interfaceLanguage, key);
  return (
    <div
      data-testid="training-listening-face"
      data-listening-mode={mode}
      role="region"
      aria-label={contentLabel}
      className={`min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-[14px] outline-none ${approvedCard.cardScroll}`}
    >
      <div className="flex min-h-full flex-col items-center justify-center gap-5 p-[18px] text-center">
        {onPlayAudio ? (
          <IconButton
            label={t("senseCard.audio.play")}
            shortcut="audio"
            disabled={busy}
            onClick={onPlayAudio}
          >
            <Volume2 aria-hidden="true" className="h-9 w-9" />
          </IconButton>
        ) : null}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
            {t("senseCard.listening.label")}
          </p>
          <p className="text-xl font-semibold text-slate-800 dark:text-slate-100">
            {t("senseCard.listening.prompt")}
          </p>
        </div>
      </div>
    </div>
  );
}

function FaceDock({
  model,
  busy,
  interfaceLanguage,
  hintAvailable,
  hintVisible,
  showHintLabel,
  hideHintLabel,
  showAnswerLabel,
  onToggleHint,
  onShowAnswer,
  showAnswerRef,
  onAction,
  reportAction,
  exclusionAction,
}: {
  model: TrainingSenseCardModel;
  busy: boolean;
  interfaceLanguage: OnboardingLanguage;
  hintAvailable: boolean;
  hintVisible: boolean;
  showHintLabel: string;
  hideHintLabel: string;
  showAnswerLabel: string;
  onToggleHint: () => void;
  onShowAnswer: () => void;
  showAnswerRef: React.RefObject<HTMLButtonElement>;
  onAction: (capability: PlatformSenseCardCapabilityV2) => void;
  reportAction?: React.ReactNode;
  exclusionAction?: React.ReactNode;
}) {
  const t = (key: string) => platformV2Message(interfaceLanguage, key);

  return (
    <div className="flex h-full flex-col gap-[6px]">
      <TrainingCardFaceControls
        {...{
          busy,
          hintAvailable,
          hintVisible,
          showHintLabel,
          hideHintLabel,
          showAnswerLabel,
          onToggleHint,
          onShowAnswer,
          showAnswerRef,
        }}
      />
      {reportAction || exclusionAction || model.markKnownCapability ? (
        <SecondaryActionRow reportAction={reportAction}>
          {exclusionAction ??
            (model.markKnownCapability ? (
              <MarkKnownAction
                capability={model.markKnownCapability}
                busy={busy}
                label={t(model.markKnownCapability.messageKey)}
                onAction={onAction}
              />
            ) : null)}
        </SecondaryActionRow>
      ) : null}
    </div>
  );
}

const reviewRating: Record<TrainingSenseCardModel["reviewCapabilities"][number]["reviewResult"], Rating> = {
  fail: "Again",
  hard: "Hard",
  success: "Good",
  easy: "Easy",
};


function getReviewCapabilities(model: TrainingSenseCardModel, mode: TrainingMode) {
  return mode === "listen-recognize"
      ? model.reviewCapabilities.filter(
          (capability) =>
            capability.reviewResult === "fail" ||
            capability.reviewResult === "success",
        )
      : model.reviewCapabilities;
}

function AnswerDock({
  model,
  mode,
  busy,
  ratingBusy,
  interfaceLanguage,
  primaryActionRef,
  learn,
  onAction,
  reportAction,
  exclusionAction,
}: {
  model: TrainingSenseCardModel;
  mode: TrainingMode;
  busy: boolean;
  ratingBusy: boolean;
  interfaceLanguage: OnboardingLanguage;
  primaryActionRef: React.RefObject<HTMLButtonElement>;
  learn?: () => void;
  onAction: (capability: PlatformSenseCardCapabilityV2) => void;
  reportAction?: React.ReactNode;
  exclusionAction?: React.ReactNode;
}) {
  const t = (key: string) => platformV2Message(interfaceLanguage, key);
  const reviewCapabilities = getReviewCapabilities(model, mode);
  const learnShortcut = useTrainingShortcut("learn");

  if (model.isKnown && model.undoKnownCapability) {
    return (
      <div className={approvedCard.known}>
        <span className="inline-flex items-center gap-2">
          <Check aria-hidden="true" className="h-4 w-4" /> {t("senseCard.known.marked")}
        </span>
        <button ref={primaryActionRef} type="button" data-training-answer-action disabled={busy} onClick={() => onAction(model.undoKnownCapability!)}>
          {t(model.undoKnownCapability.messageKey)}
        </button>
      </div>
    );
  }

  const reviewLabel = (capability: (typeof reviewCapabilities)[number]) =>
    mode === "listen-recognize"
      ? t(capability.reviewResult === "fail" ? "senseCard.listening.fail" : "senseCard.listening.success")
      : t(capability.messageKey);

  return (
    <div className={approvedCard.dock}>
      {learn ? (
        <button
          data-onboarding="learn" ref={primaryActionRef} data-training-answer-action data-training-learn-action
          type="button"
          data-training-press="learn"
          aria-keyshortcuts={learnShortcut.aria}
          disabled={busy}
          onClick={learn}
          className={approvedCard.primary}
        >
          <TrainingShortcutLabel label={t(model.learnCapability?.messageKey ?? "senseCard.learning.start")} badge={learnShortcut.badge} />
        </button>
      ) : null}

      {reviewCapabilities.length ? (
        <div data-testid="training-review-grid" className="shrink-0">
          <RatingControls
            language={interfaceLanguage}
            height="adaptive"
            trainingShortcuts
            disabled={ratingBusy}
            label={t("senseCard.sections.reviewPrompt")}
            firstRef={primaryActionRef}
            options={reviewCapabilities.map((capability) => ({
              rating: reviewRating[capability.reviewResult],
              label: reviewLabel(capability),
            }))}
            onRate={(rating) => {
              const capability = reviewCapabilities.find((candidate) => reviewRating[candidate.reviewResult] === rating);
              if (capability) onAction(capability);
            }}
          />
        </div>
      ) : null}

      <SecondaryActionRow reportAction={reportAction}>
        {exclusionAction ??
          (model.markKnownCapability ? (
            <MarkKnownAction
              capability={model.markKnownCapability}
              busy={busy}
              label={t(model.markKnownCapability.messageKey)}
              onAction={onAction}
            />
          ) : null)}
      </SecondaryActionRow>
    </div>
  );
}

function MarkKnownAction({
  capability,
  busy,
  label,
  onAction,
}: {
  capability: NonNullable<TrainingSenseCardModel["markKnownCapability"]>;
  busy: boolean;
  label: string;
  onAction: (capability: PlatformSenseCardCapabilityV2) => void;
}) {
  return (
    <button
      type="button"
      disabled={busy}
      data-onboarding="known" onClick={() => onAction(capability)}
      className={senseCardQuietAction()}
    >
      <Check aria-hidden="true" className="h-4 w-4" /> {label}
    </button>
  );
}
