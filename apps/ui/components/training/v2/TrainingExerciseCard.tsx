"use client";
import type { CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import type { TranslationPreparationState } from "@/components/practice/article/TranslationFeedback";
import { ExerciseReading } from "./ExerciseReading";
import { TrainingAnswerTranslationProvider } from "./TrainingAnswerTranslation";
import React from "react";
import {useAdditionalTranslationLanguage} from "@/components/practice/article/AdditionalCardTranslation";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import {
  hasTrainingCardTranslation,
  type TrainingExercisePresentation,
} from "@/lib/training/exerciseCardPresentation";
import { useTrainingCardShortcuts } from "../TrainingShortcutContext";
import { useTrainingMediaOnPresentation, type TrainingAudioAction } from "../TrainingMediaPins";
import { useCardVerticalSwipe } from "@/components/practice/ui/useTranslationSwipe";
import { useTrainingPromptReveal } from "@/components/practice/ui/useTrainingPromptReveal";
import { RatingControls, type Rating } from "@/components/practice/RatingControls";
import {
  TrainingCardShell,
  TrainingCardFace,
  TrainingCardAnswerHeader,
  TrainingCardAnswerBody,
  TrainingCardFaceControls,
  trainingStageClassName,
} from "./TrainingCardTemplates";

type Grade = "fail" | "hard" | "success" | "easy";
const ratingGrades: Record<Rating, Grade> = { Again: "fail", Hard: "hard", Good: "success", Easy: "easy" };

/** Presentation only: the session owns target identity, retries, and grade persistence. */
export function TrainingExerciseCard({
  currentCard,
  entryId,
  contentLanguage,
  translationLanguage,
  presentation,
  interfaceLanguage,
  revealed,
  onReveal,
  busy,
  mediaIdentity = presentation.promptTarget.contentNodeId,
  mediaReady = true,
  onGrade,
  onPlayAudio,
  onOpenDetails,
  onRequestTranslation,
  translationState,
  secondaryActions,
  notice,
}: {
  currentCard?: CurrentTrainingCardContext;
  entryId?: string;
  contentLanguage?: string;
  translationLanguage?: string;
  presentation: TrainingExercisePresentation;
  interfaceLanguage: OnboardingLanguage;
  revealed: boolean;
  onReveal: () => void;
  busy: boolean;
  mediaIdentity?: string;
  mediaReady?: boolean;
  onGrade: (grade: Grade) => void;
  onPlayAudio?: TrainingAudioAction;
  onOpenDetails?: () => void;
  onRequestTranslation?: () => void;
  translationState?: TranslationPreparationState;
  secondaryActions?: React.ReactNode;
  notice?: React.ReactNode;
}) {
  const [hintVisible, setHintVisible] = React.useState(false);
  const [translationVisible, setTranslationVisible] = React.useState(
    presentation.answerTranslationInitiallyVisible ?? false,
  );
  const stageRef = React.useRef<HTMLElement>(null);
  const revealRef = React.useRef<HTMLButtonElement>(null);
  const firstGradeRef = React.useRef<HTMLButtonElement>(null);
  const { capture, moving } = useTrainingPromptReveal({ root: stageRef, revealed,
    enabled: !presentation.standaloneIdiom, identity: presentation.promptTarget.contentNodeId });
  const reveal = () => { capture(); onReveal(); };
  const actionBusy = busy || moving;
  const t = (key: string) => platformV2Message(interfaceLanguage, key);
  const additionalLanguage = useAdditionalTranslationLanguage(contentLanguage);
  const hasTranslation = hasTrainingCardTranslation(presentation.answer);
  const translationAvailable = hasTranslation || Boolean(onRequestTranslation) || Boolean(additionalLanguage && entryId);
  const feedback = {
    translationPending: translationState === "pending",
    translationFailed: translationState === "failed",
    onRetryTranslation: onRequestTranslation,
  };
  const showTranslation = () => {
    setTranslationVisible(true);
    onRequestTranslation?.();
  };
  const toggleTranslation = () => {
    if (actionBusy) return;
    if (translationVisible) setTranslationVisible(false);
    else void showTranslation();
  };
  useTrainingMediaOnPresentation({
    identity: mediaIdentity,
    side: revealed ? "answer" : "face",
    ready: mediaReady && !actionBusy,
    onPlayAudio: revealed ? onPlayAudio : undefined,
    onShowTranslation: translationAvailable ? () => { if (!translationVisible) void showTranslation(); } : undefined,
  });

  useCardVerticalSwipe({root: stageRef, enabled: revealed && !actionBusy && translationAvailable, onToggle: () => void toggleTranslation(), audioEnabled: !actionBusy && Boolean(onPlayAudio), onPlayAudio});

  React.useEffect(() => {
    stageRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (revealed && !moving) firstGradeRef.current?.focus();
  }, [revealed, moving]);

  const toggleHint = () => setHintVisible(visible => !visible);
  const pressFeedback = useTrainingCardShortcuts(stageRef, busy ? {} : {
    ...(!moving && {
      answer: revealed ? undefined : reveal,
      audio: onPlayAudio,
      hint: !revealed && presentation.hint ? toggleHint : undefined,
      translation: revealed && translationAvailable ? toggleTranslation : undefined,
    }),
    ...(revealed && {
      again: () => onGrade("fail"),
      hard: () => onGrade("hard"),
      good: () => onGrade("success"),
      easy: () => onGrade("easy"),
    }),
  });

  return (
    <section
      ref={stageRef}
      {...pressFeedback}
      data-training-shortcut-card
      tabIndex={-1}
      aria-label={t("senseCard.training.cardChanged")}
      data-testid="training-exercise-card"
      data-side={revealed ? "answer" : "face"}
      data-reveal-moving={moving ? "true" : undefined}
      className={trainingStageClassName()}
    >
      {notice}
      <TrainingAnswerTranslationProvider currentCard={currentCard} entryId={entryId} contentLanguage={contentLanguage}>
      <TrainingCardShell illustrated={Boolean(presentation.standaloneIdiom)} answerVisible={revealed} contentLabel={t("senseCard.training.content")} scrollMoreLabel={t("senseCard.scroll.more")} onReachEnd={() => firstGradeRef.current?.focus()}>
        {presentation.standaloneIdiom ? (
          <ExerciseReading {...feedback} model={presentation.answer} scene={presentation.standaloneIdiom.scene}
            reverse={presentation.standaloneIdiom.reverse} language={interfaceLanguage} contentLanguage={contentLanguage}
            translationLanguage={translationLanguage} revealed={revealed} busy={actionBusy}
            translationVisible={translationVisible} onTranslation={translationAvailable ? toggleTranslation : undefined}
            onAudio={onPlayAudio ? () => onPlayAudio() : undefined} onDetails={onOpenDetails}/>
        ) : revealed ? (
          <>
            <TrainingCardAnswerHeader {...feedback}
              interfaceLanguage={interfaceLanguage}
              model={presentation.answer}
              translationLanguage={translationLanguage}
              translationVisible={translationVisible}
              contentLanguage={contentLanguage} translationAvailable={translationAvailable}
              translationLabel={t(translationAvailable ? "senseCard.translation.request" : "senseCard.translation.disabled")}
              audioLabel={t("senseCard.audio.play")}
              moreLabel={t("senseCard.wordDetails.open")}
              busy={actionBusy}
              onToggleTranslation={toggleTranslation}
              onPlayAudio={onPlayAudio}
              onOpenDetails={onOpenDetails}
            />
            <TrainingCardAnswerBody {...feedback}
              translationFailed={feedback.translationFailed && Boolean(presentation.answer.entryTranslation)}
              model={presentation.answer}
              contentLanguage={contentLanguage}
              translationLanguage={translationLanguage}
              translationVisible={translationVisible}
              interfaceLanguage={interfaceLanguage}
              onReachEnd={() => firstGradeRef.current?.focus()}
            />
          </>
        ) : (
          <TrainingCardFace
            prompt={presentation.prompt}
            label={presentation.label}
            hint={presentation.hint}
            hintVisible={hintVisible}
            hintLabel={presentation.hint?.label ?? ""}
            contentLabel={t("senseCard.training.content")}
          />
        )}
      </TrainingCardShell>
      </TrainingAnswerTranslationProvider>
      <footer className="shrink-0 flex flex-col gap-2">
        {revealed ? (
          <RatingControls language={interfaceLanguage} height="adaptive" trainingShortcuts disabled={busy}
            label={t("senseCard.sections.reviewPrompt")} firstRef={firstGradeRef}
            options={(Object.keys(ratingGrades) as Rating[]).map(rating => ({ rating, label: t(`senseCard.review.${ratingGrades[rating]}`) }))}
            onRate={rating => onGrade(ratingGrades[rating])} />
        ) : (
          <TrainingCardFaceControls
            busy={actionBusy}
            hintAvailable={Boolean(presentation.hint)}
            hintVisible={hintVisible}
            showHintLabel={t("senseCard.hint.show")}
            hideHintLabel={t("senseCard.hint.hide")}
            showAnswerLabel={t("senseCard.answer.show")}
            onToggleHint={toggleHint}
            onShowAnswer={reveal}
            showAnswerRef={revealRef}
          />
        )}
        {secondaryActions}
      </footer>
    </section>
  );
}
