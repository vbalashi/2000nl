"use client";
import { localizedField } from "@/lib/i18n/catalog";

import { useCardLoadDiagnostics } from "@/lib/diagnostics/useCardLoadDiagnostics";
import { useCurrentTrainingCard, usePresentedTrainingCard, type PresentedTrainingCard } from "../v2/useCurrentTrainingCard";
import { readCurrentTrainingCard, type CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import { useAdditionalTranslationLanguage } from "@/components/practice/article/AdditionalCardTranslation";
import { useLatchedTranslationBuffer } from "../v2/useLatchedTranslationBuffer";

import React from "react";
import { useTrainingExerciseLookahead, useTrainingExerciseSession } from "../useTrainingExerciseSession";
import { idiomExerciseAdapter, idiomExerciseLookahead } from "./trainingExerciseAdapters";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type {
  PlatformIdiomExerciseSessionV2,
} from "../../../../../packages/shared/types/platformV2";
import { idiomText, type IdiomExerciseContent } from "@/lib/training/idiomExerciseContent";

import { TrainingCompletion, type TrainingCompletionActions } from "../v2/TrainingCompletion";
import { TrainingCardLoadingState, TrainingSessionState } from "../v2/TrainingSessionState";
import { TrainingSessionV2Layout } from "../v2/TrainingSessionV2Layout";
import { TrainingSessionNotice } from "../v2/TrainingSessionSurface";
import { TrainingSessionChrome } from "../v2/TrainingSessionChrome";

import { TrainingSessionStatsFooter } from "../TrainingSessionStatsFooter";
import { useIdiomTrainingStats } from "./useIdiomTrainingStats";

import { TrainingExerciseKnownChoice } from "../v2/TrainingExerciseKnownChoice";
import { trainingExclusionCopy } from "../v2/TrainingExcludeAction";
import { TrainingIdiomCard } from "./TrainingIdiomCard";

import { useRecordedStudyTime } from "../useRecordedStudyTime";

import type { TrainingSessionProgress } from "@/lib/training/sessionLifecycle";

import type {CardFilter, TrainingSessionSize} from "@/lib/types";
type Props = TrainingCompletionActions & {
  presentationActive?: boolean;
  interactionDisabled?: boolean;
  limitSpeculation?: boolean;
  authorityRefreshing?: boolean;
  cardFilter?: CardFilter;
  sessionName?: string;
  sessionSize?: TrainingSessionSize;
  studyTimeEnabled?: boolean;
  userId: string;
  session: PlatformIdiomExerciseSessionV2;
  contentLanguageCode: string;
  translationTargetLanguageCode: string | null;
  interfaceLanguage: OnboardingLanguage;
  onExit: () => void;
  onProgress?: (progress: TrainingSessionProgress) => void;
  onSessionSuperseded?: () => void;
  onHistory?: () => void;
  onPlayResolvedAudio?: (url: string, label: string) => void | Promise<boolean>;
  onCurrentCardContextChange?: (value: PresentedTrainingCard | null) => void;
  onOpenDetails?: (details: {
    currentCard?: CurrentTrainingCardContext;
    group: IdiomExerciseContent["group"];
    entry: IdiomExerciseContent["entry"];
  }) => void;
};

export function TrainingIdiomSession({
  sessionName,
  sessionSize,
  interactionDisabled=false,
  limitSpeculation,
  authorityRefreshing=false,
  cardFilter = "both",
  studyTimeEnabled = false,
  userId,
  presentationActive = true,
  session,
  contentLanguageCode,
  translationTargetLanguageCode,
  interfaceLanguage,
  onExit,
  onProgress,
  onRestart, onEdit, pending, startFailed,
  onSessionSuperseded,
  onHistory,
  onPlayResolvedAudio,
  onOpenDetails,
  onCurrentCardContextChange,
}: Props) {
  const t = getUiMessages(interfaceLanguage).trainingExercises.idiom;
  const currentReadRef = React.useRef<{targetId:string; context:CurrentTrainingCardContext} | null>(null);
  const identity = JSON.stringify([userId, session.sessionId, session.runGeneration]);
  const runtime = useTrainingExerciseSession({
    identity,
    preparationIdentity:JSON.stringify([contentLanguageCode,translationTargetLanguageCode]),session,
    adapter:idiomExerciseAdapter({userId,sessionId:session.sessionId,contentLanguageCode,translationTargetLanguageCode,readPermit:currentReadRef}),
    limitSpeculation: limitSpeculation,
    lookahead: session.runGeneration !== null && (limitSpeculation || process.env.NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED === "true")
      ? idiomExerciseLookahead({ userId, sessionId: session.sessionId, contentLanguageCode, translationTargetLanguageCode }, session.runGeneration)
      : undefined,
    onProgress,onSuperseded:onSessionSuperseded ?? onExit,
  });
  const {candidate,content,revealed,setRevealed,loading,submitting,failed:error,terminal,superseded,completed:completedCount,replaceSession}=runtime;
  const footerStats = useIdiomTrainingStats(session.sessionId, completedCount);
  const currentCard = useCurrentTrainingCard({ userId, reserved: runtime.reservation, active: !superseded && presentationActive && Boolean(candidate && content) && !loading && !terminal,
    target: candidate && content ? { sessionId: session.sessionId, entryId: candidate.entryId,
      cardTypeId: `${candidate.family}:${candidate.direction}`, targetId: candidate.targetId, direction: candidate.direction,
      sourceVersion: content.entry.sourceVersion ?? 0, stateRevision: candidate.state?.stateRevision ?? "untracked" } : null });
  useTrainingExerciseLookahead(runtime, currentCard);
  useCardLoadDiagnostics(JSON.stringify([userId, session.sessionId, candidate?.targetId]),
    superseded || !presentationActive || terminal ? "inactive" : currentCard.failed || (error && !candidate) ? "failed" : loading || (candidate && !currentCard.ready) ? "loading" : "ready");
  usePresentedTrainingCard(presentationActive && !superseded && !loading && !terminal &&
    candidate && currentCard.displayReady && content ? {
    userId, group: content.group, entry: content.entry, sessionId: session.sessionId,
    presentationIdentity: JSON.stringify([session.sessionId, session.runGeneration, candidate.targetId, candidate.direction]),
    pendingMeaning: !currentCard.ready,
    exercise: candidate.direction === "direct" ? {prompt:idiomText(content),answer:content.explanation.text}
      : {prompt:content.explanation.text,answer:idiomText(content)}, cardSide: revealed ? "back" : "front", currentCard: currentCard.context } : null, onCurrentCardContextChange);
  React.useLayoutEffect(()=>{currentReadRef.current = currentCard.context && candidate ? {targetId:candidate.targetId,context:currentCard.context} : null;},[candidate,currentCard.context]);
  const additionalTranslationLanguage = useAdditionalTranslationLanguage(contentLanguageCode);
  useLatchedTranslationBuffer({ ownerId: userId, sessionId: session.sessionId, generation: session.runGeneration, currentEntryId: candidate?.entryId, currentOrdinal: session.members.find(member => member.targetId === candidate?.targetId)?.ordinal, targetLanguageCode: translationTargetLanguageCode, additionalTargetLanguageCode: additionalTranslationLanguage, members: session.members });

  const [choiceIdentity,setChoiceIdentity]=React.useState<string|null>(null);
  const choiceOpen=choiceIdentity===`${session.sessionId}:${candidate?.targetId}`;

  useRecordedStudyTime({ ownerId: userId, sessionId: session.sessionId, family: "idiom", entryId: candidate?.entryId, targetId: candidate?.targetId,
    enabled: studyTimeEnabled && currentCard.ready && Boolean(candidate && content) && !loading && !terminal && !submitting && !choiceOpen });

  const waitingForCard = loading || Boolean(candidate && !currentCard.displayReady && !currentCard.failed);
  const preparationFailed = error && !candidate && !loading && !terminal;
  const sessionPresentation = {
    kind: "planned" as const,
    position: Math.min(completedCount, session.requestedTotal),
    total: session.requestedTotal,
    fraction: session.requestedTotal > 0
      ? Math.min(completedCount / session.requestedTotal, 1)
      : 0,
  };

  if (superseded) return null;

  return (
    <TrainingSessionV2Layout
      authorityRefreshing={authorityRefreshing && !submitting && !choiceOpen}
      approvedPresentation={true}
            phase={waitingForCard ? "loading" : currentCard.failed || (error && !candidate) ? "failure" : "ready"}
      chrome={
        <TrainingSessionChrome
          approvedPresentation={true}
          interfaceLanguage={interfaceLanguage}
          scenario="idiom"
          mode={
            (candidate?.direction ?? session.direction) !== "reverse"
              ? "word-to-definition"
              : "definition-to-word"
          }
          cardFilter={cardFilter}
          sessionName={sessionName || t.title}
          presentation={sessionPresentation}
          unlimited={sessionSize === "all-due-today"}
          onHistory={onHistory}
          onClose={onExit}
          disabled={submitting || choiceOpen}
        />
      }
      notice={!preparationFailed && error ? <TrainingSessionNotice notice={{kind:"error",message:t.failed,retryLabel:t.retry,retryDisabled:submitting||loading,onRetry:()=>void runtime.retry()}} /> : null}
      footer={
        <TrainingSessionStatsFooter
          {...footerStats}
          interfaceLanguage={interfaceLanguage}
        />
      }
    >
      {candidate && !loading && currentCard.failed ? <TrainingSessionState failure title={t.failed}
        action={{ label: t.retry, onClick: currentCard.retry }} /> : null}
      <TrainingCardLoadingState key={identity} loading={waitingForCard} title={t.loading} />
      {preparationFailed ? <TrainingSessionState failure title={t.failed} announcement="alert"
        action={{label:t.retry,onClick:()=>void runtime.retry()}} /> : null}
      {!loading && terminal ? <TrainingCompletion sessionSize={sessionSize} empty={terminal==="empty"} emptyDetail={cardFilter==="review" && session.plannedTotal===0?localizedField("idiomSession", "noDue")[interfaceLanguage]:undefined} ownerId={userId} sessionId={session.sessionId} interfaceLanguage={interfaceLanguage} completedCount={completedCount} onExit={onExit} onRestart={onRestart} onEdit={onEdit} pending={pending} startFailed={startFailed} /> : null}
      {!loading && !terminal && currentCard.displayReady && candidate && content ? (
        choiceOpen ? <TrainingExerciseKnownChoice key={choiceIdentity!} targetId={candidate.targetId} entryId={candidate.entryId} sessionId={session.sessionId} family="idiom" direction={candidate.direction} prompt={idiomText(content)} answer={content.explanation.text} language={interfaceLanguage} contentLanguage={contentLanguageCode} originSide={revealed?"answer":"face"} disabled={interactionDisabled||submitting} onBack={()=>setChoiceIdentity(null)} onStarting={runtime.prepareExternalAcceptance} onAccepted={runtime.acceptAndAdvance} onSuperseded={runtime.replaceSession}/> : <TrainingIdiomCard
          presentationActive={presentationActive}
          currentCard={currentCard.context}
          key={`${session.sessionId}:${candidate.targetKey}:${translationTargetLanguageCode ?? "off"}`}
          candidate={candidate}
          content={content}
          userId={userId}
          contentLanguageCode={contentLanguageCode}
          translationTargetLanguageCode={translationTargetLanguageCode}
          onPlayResolvedAudio={onPlayResolvedAudio}
          onOpenDetails={onOpenDetails}
          interfaceLanguage={interfaceLanguage}
          revealed={revealed}
          onReveal={() => setRevealed(true)}
          busy={(interactionDisabled && !authorityRefreshing) || !currentCard.ready || submitting || choiceOpen || runtime.actionRetryRequired || runtime.recoveringGrade}
          mediaReady={!interactionDisabled && currentCard.ready}
          onExclude={() => setChoiceIdentity(`${session.sessionId}:${candidate.targetId}`)}
          onGrade={(result) => { if(!interactionDisabled && currentCard.ready && !choiceOpen)void runtime.grade(result); }}
        />
      ) : null}
    </TrainingSessionV2Layout>
  );
}
