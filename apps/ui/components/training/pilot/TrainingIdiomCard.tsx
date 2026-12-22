"use client";
import { useTrainingAudioPlayback } from "../useTrainingAudioPlayback";
import {useEntryNoteMaterial} from "../useEntryNoteMaterial";
import { readCurrentTrainingCard, type CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import { resolveIdiomExerciseContent } from "@/lib/training/idiomExerciseContent";
import React from "react";
import { useTrainingAnswerTranslationPreparation } from "@/components/training/v2/TrainingAnswerTranslation";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type {
  PlatformIdiomExerciseCandidateV2,
  PlatformTrainingExerciseReviewResultV2,
} from "../../../../../packages/shared/types/platformV2";
import type { IdiomExerciseContent } from "@/lib/training/idiomExerciseContent";
import { buildIdiomCardPresentation } from "@/lib/training/idiomCardPresentation";
import { loadIdiomExerciseContent } from "@/lib/training/idiomExerciseLoader";
import {
  resolvePlatformV2Audio,
} from "@/lib/platform/platformV2TrainingMediaClient";
import { TrainingCardSecondaryActions, trainingCardReportAction } from "../v2/TrainingCardTemplates";
import { TrainingExcludeAction } from "../v2/TrainingExcludeAction";
import { TrainingExerciseCard } from "../v2/TrainingExerciseCard";

/** Non-learning actions reuse Platform services; grades remain with the session. */
export function TrainingIdiomCard({
  currentCard,
  presentationActive=true,
  userId,
  candidate,
  content: initialContent,
  contentLanguageCode,
  translationTargetLanguageCode,
  interfaceLanguage,
  revealed,
  onReveal,
  busy,
  mediaReady,
  onGrade,
  onExclude,
  onPlayResolvedAudio,
  onOpenDetails,
}: {
  currentCard?:CurrentTrainingCardContext;
  presentationActive?:boolean;
  userId: string;
  candidate: PlatformIdiomExerciseCandidateV2;
  content: IdiomExerciseContent;
  contentLanguageCode: string;
  translationTargetLanguageCode: string | null;
  interfaceLanguage: OnboardingLanguage;
  revealed: boolean;
  onReveal: () => void;
  busy: boolean;
  mediaReady?: boolean;
  onGrade: (result: PlatformTrainingExerciseReviewResultV2) => void;
  onExclude?: () => void;
  onPlayResolvedAudio?: (url: string, label: string) => void | Promise<boolean>;
  onOpenDetails?: (details: {
    currentCard?: CurrentTrainingCardContext;
    group: IdiomExerciseContent["group"];
    entry: IdiomExerciseContent["entry"];
  }) => void;
}) {
  const [content, setContent] = React.useState(initialContent);
  const [failed, setFailed] = React.useState(false);
  const [translationRequested, setTranslationRequested] = React.useState(false);
  React.useEffect(() => {
    setContent(initialContent);
    setTranslationRequested(false);
    setFailed(false);
  }, [initialContent, translationTargetLanguageCode]);
  const noteMaterial=useEntryNoteMaterial({userId,entryId:content.entry.entryId,scope:JSON.stringify([candidate.targetId,currentCard?.sessionId,currentCard?.permitId]),active:presentationActive&&content.entry.noteMaterial!==undefined,busy});
  const presentation = React.useMemo(
    () =>
      buildIdiomCardPresentation({
        content:{...content,entry:{...content.entry,noteMaterial}},
        direction: candidate.direction,
        interfaceLanguage,
        translationTargetLanguageCode,
        repeatCount: candidate.state?.seenCount ?? 0,
      }),
    [content, candidate, interfaceLanguage, translationTargetLanguageCode,noteMaterial],
  );
  const translation = content.entry.capabilities?.find(
    (cap) =>
      cap.actionId === "request-translation" &&
      cap.targetLanguageCode === translationTargetLanguageCode,
  );
  const translationPreparing = useTrainingAnswerTranslationPreparation({
    entry: content.entry,
    currentCard,
    targetLanguageCode: translationTargetLanguageCode,
    // A standalone expression is already a complete exercise in the study language.
    paused: busy || Boolean(content.standalone && !translationRequested),
    refresh: async signal => {
      if(currentCard){
        const payload=await readCurrentTrainingCard(userId,{...currentCard,entryId:candidate.entryId,cardTypeId:"word-to-definition",contentLanguageCode,translationTargetLanguageCode},signal);
        if(signal.aborted)return null;
        const next=resolveIdiomExerciseContent(candidate,payload.groups[0]);
        if(!next)throw new Error("translation_content_unavailable");
        setContent(next);return next.entry;
      }
      const loaded = await loadIdiomExerciseContent({ candidate, contentLanguageCode, translationTargetLanguageCode, signal });
      if (signal.aborted) return null;
      if (loaded.state !== "ready") throw new Error("translation_content_unavailable");
      setContent(loaded.content);
      return loaded.content.entry;
    },
  });
  // Keep the same scoped reader, cancellation, polling and retry path as word cards.
  const requestTranslation = () => {
    if (translationPreparing.status === "failed" || (content.standalone && !translationRequested)) {
      setTranslationRequested(true);
      translationPreparing.retry();
    }
  };

  const playAudio = useTrainingAudioPlayback({
    identity: JSON.stringify([userId, candidate.targetKey, currentCard?.sessionId, currentCard?.permitId, translationTargetLanguageCode]),
    active: presentationActive,
    enabled: Boolean(content.group.header.audio && onPlayResolvedAudio) && !busy,
    onStart: () => setFailed(false),
    resolve: signal => resolvePlatformV2Audio({
      cacheOwnerId: userId, capability: content.group.header.audio!,
      entryId: content.entry.entryId, sourceVersion: content.entry.sourceVersion,
      currentCard, signal, text: content.headword,
    }),
    onPlay: url => onPlayResolvedAudio?.(url, content.headword),
    onError: () => setFailed(true),
  });

  return (
    <>
      <TrainingExerciseCard
        currentCard={currentCard}
        entryId={content.entry.entryId}
        contentLanguage={contentLanguageCode}
        translationLanguage={translationTargetLanguageCode ?? undefined}
        presentation={presentation}
        interfaceLanguage={interfaceLanguage}
        revealed={revealed}
        onReveal={onReveal}
        busy={busy}
        mediaIdentity={JSON.stringify([currentCard?.sessionId, candidate.targetKey])}
        mediaReady={mediaReady}
        onGrade={onGrade}
        onPlayAudio={
          content.group?.header.audio && onPlayResolvedAudio
            ? trigger => { void playAudio(trigger); }
            : undefined
        }
        onOpenDetails={
          onOpenDetails
            ? () =>
                onOpenDetails({ group: content.group, entry: content.entry, ...(currentCard ? { currentCard } : {}) })
            : undefined
        }
        translationState={translationPreparing.status}
        onRequestTranslation={translation ? requestTranslation : undefined}
        notice={
          failed ? (
            <p
              role="alert"
              className="shrink-0 text-sm text-rose-600 dark:text-rose-300"
            >
              {getUiMessages(interfaceLanguage).trainingSession.exclusion.failed}
            </p>
          ) : null
        }
        secondaryActions={
          <TrainingCardSecondaryActions reportAction={trainingCardReportAction({
            group: content.group, entry: content.entry, interfaceLanguage, disabled: busy,
            target: {
              kind: "content-node", entryId: content.entry.entryId, nodeKind: content.standalone ? "definition" : "idiom",
              contentNodeId: content.expression.contentNodeId,
              sourceTextFingerprint: content.expression.sourceTextFingerprint,
            },
          })}>
            {onExclude ? (
              <TrainingExcludeAction
                language={interfaceLanguage}
                disabled={busy}
                onClick={onExclude}
                onChooseKnown={onExclude}
              />
            ) : null}
          </TrainingCardSecondaryActions>
        }
      />
    </>
  );
}
