"use client";
import { useTrainingAudioPlayback } from "../useTrainingAudioPlayback";
import {useEntryNoteMaterial} from "../useEntryNoteMaterial";
import { useCurrentTrainingCard, usePresentedTrainingCard, type PresentedTrainingCard } from "../v2/useCurrentTrainingCard";
import { readCurrentTrainingCard, type CurrentTrainingCardContext } from "@/lib/platform/trainingCurrentCardClient";
import { useAdditionalTranslationLanguage } from "@/components/practice/article/AdditionalCardTranslation";
import { useLatchedTranslationBuffer } from "../v2/useLatchedTranslationBuffer";
import { useDictionaryTranslationRecovery } from "@/lib/translation/useDictionaryTranslationRecovery";
import { useTrainingAnswerTranslationPreparation } from "@/components/training/v2/TrainingAnswerTranslation";
import { translationPendingCopy } from "@/lib/training/translationPendingCopy";
import React, { useEffect, useRef } from "react";
import { useTrainingExerciseLookahead, useTrainingExerciseSession } from "../useTrainingExerciseSession";
import { sentenceExerciseAdapter, sentenceExerciseLookahead } from "./trainingExerciseAdapters";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { PlatformTranslationExerciseSessionV2 } from "../../../../../packages/shared/types/platformV2";
import { resolveSentenceExerciseContent, type SentenceExerciseContent } from "@/lib/training/sentenceExerciseContent";
import { loadSentenceExerciseContent } from "@/lib/training/sentenceExerciseLoader";
import { buildSentenceCardPresentation } from "@/lib/training/sentenceCardPresentation";
import { TrainingCompletion, type TrainingCompletionActions } from "../v2/TrainingCompletion";
import { TrainingCardLoadingState, TrainingSessionState } from "../v2/TrainingSessionState";
import { TrainingSessionV2Layout } from "../v2/TrainingSessionV2Layout";
import { TrainingSessionNotice } from "../v2/TrainingSessionSurface";
import { TrainingSessionChrome } from "../v2/TrainingSessionChrome";
import { TrainingSessionStatsFooter } from "../TrainingSessionStatsFooter";
import { useTranslationTrainingStats } from "./useTranslationTrainingStats";
import { TrainingExerciseKnownChoice } from "../v2/TrainingExerciseKnownChoice";
import { TrainingExcludeAction } from "../v2/TrainingExcludeAction";
import { TrainingExerciseCard } from "../v2/TrainingExerciseCard";
import { TrainingCardSecondaryActions, trainingCardReportAction } from "../v2/TrainingCardTemplates";
import { resolvePlatformV2Audio } from "@/lib/platform/platformV2TrainingMediaClient";

import { useRecordedStudyTime } from "../useRecordedStudyTime";

import type { TrainingSessionSize } from "@/lib/types";
import type { TrainingSessionProgress } from "@/lib/training/sessionLifecycle";

type Props = TrainingCompletionActions & {
  presentationActive?: boolean;
  interactionDisabled?: boolean;
  limitSpeculation?: boolean;
  authorityRefreshing?: boolean;
  sessionName?: string;
  sessionSize?: TrainingSessionSize;
  studyTimeEnabled?: boolean;
  userId: string;
  session: PlatformTranslationExerciseSessionV2;
  contentLanguageCode: string;
  translationTargetLanguageCode: string;
  interfaceLanguage: OnboardingLanguage;
  onExit: () => void;
  onProgress?: (progress: TrainingSessionProgress) => void;
  onSessionSuperseded?: () => void;
  onHistory?: () => void;
  onPlayResolvedAudio?: (url: string, label: string) => void | Promise<boolean>;
  onCurrentCardContextChange?: (value: PresentedTrainingCard | null) => void;
  onOpenDetails?: (details: { currentCard?: CurrentTrainingCardContext; group: SentenceExerciseContent["group"]; entry: SentenceExerciseContent["entry"] }) => void;
};

export function TrainingSentenceSession(props: Props) {
  const { userId, session, contentLanguageCode, translationTargetLanguageCode, interfaceLanguage, onExit, onSessionSuperseded, onHistory, onPlayResolvedAudio, onOpenDetails } = props;
  const studyTimeEnabled = props.studyTimeEnabled ?? false;
  const t = getUiMessages(interfaceLanguage).trainingExercises.sentence;
  const currentReadRef = React.useRef<{targetId:string; context:CurrentTrainingCardContext} | null>(null);
  const identity = JSON.stringify([userId, session.sessionId, session.runGeneration]);
  const runtime = useTrainingExerciseSession({
    identity,
    preparationIdentity:JSON.stringify([contentLanguageCode,translationTargetLanguageCode]),session,
    adapter:sentenceExerciseAdapter({userId,sessionId:session.sessionId,contentLanguageCode,translationTargetLanguageCode,readPermit:currentReadRef}),
    limitSpeculation: props.limitSpeculation,
    lookahead: session.runGeneration !== null && (props.limitSpeculation || process.env.NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED === "true")
      ? sentenceExerciseLookahead({ userId, sessionId: session.sessionId, contentLanguageCode, translationTargetLanguageCode }, session.runGeneration)
      : undefined,
    onProgress:props.onProgress,onSuperseded:onSessionSuperseded ?? onExit,
  });
  const {candidate,content,setContent,revealed,setRevealed,loading,submitting,failed,setFailed,terminal,completed,loadNext}=runtime;
  const translationPending=runtime.pendingEntryId!==null;
  const currentCard = useCurrentTrainingCard({ userId, reserved: runtime.reservation, active: props.presentationActive !== false && Boolean(candidate && content) && !loading && !terminal,
    target: candidate && content ? { sessionId: session.sessionId, entryId: candidate.entryId,
      cardTypeId: `${candidate.family}:${candidate.direction}`, targetId: candidate.targetId, direction: candidate.direction,
      sourceVersion: content.entry.sourceVersion ?? 0, stateRevision: candidate.state?.stateRevision ?? "untracked" } : null });
  useTrainingExerciseLookahead(runtime, currentCard);
  React.useLayoutEffect(()=>{currentReadRef.current = currentCard.context && candidate ? {targetId:candidate.targetId,context:currentCard.context} : null;},[candidate,currentCard.context]);
  const additionalTranslationLanguage = useAdditionalTranslationLanguage(contentLanguageCode);
  useLatchedTranslationBuffer({ ownerId: userId, sessionId: session.sessionId, generation: session.runGeneration, currentEntryId: candidate?.entryId, currentOrdinal: candidate?.ordinal, targetLanguageCode: translationTargetLanguageCode, additionalTargetLanguageCode: additionalTranslationLanguage, members: session.members });
  const stats = useTranslationTrainingStats(session.sessionId, completed);

  useDictionaryTranslationRecovery({entryId:runtime.pendingEntryId,targetLanguageCode:translationTargetLanguageCode,enabled:translationPending&&!submitting,refresh:()=>void loadNext(false,true)});
  useTrainingAnswerTranslationPreparation({entry:content?.entry??null,targetLanguageCode:translationTargetLanguageCode,currentCard:currentCard.context,paused:!currentCard.ready||loading||submitting,
    refresh:async signal=>{
      if(!candidate)return null;
      if(currentCard.context){
        const payload=await readCurrentTrainingCard(userId,{...currentCard.context,entryId:candidate.entryId,cardTypeId:"word-to-definition",contentLanguageCode,translationTargetLanguageCode},signal);
        if(signal.aborted)return null;
        const group=payload.groups.find(item=>item.entries.some(entry=>entry.kind==="sense-card"&&entry.entryId===candidate.entryId));
        const refreshed=group&&resolveSentenceExerciseContent(candidate,group);
        if(refreshed){setContent(refreshed);return refreshed.entry;}return null;
      }
      const loaded=await loadSentenceExerciseContent({candidate,contentLanguageCode,translationTargetLanguageCode,signal});
      if(signal.aborted)return null;
      if(loaded.state==="ready"){setContent(loaded.content);return loaded.content.entry;}
      return null;
    },
  });
  const [choiceIdentity,setChoiceIdentity]=React.useState<string|null>(null);
  const choiceOpen=choiceIdentity===`${session.sessionId}:${candidate?.targetId}`;
  useRecordedStudyTime({ ownerId: userId, sessionId: session.sessionId, family: "sentence", entryId: candidate?.entryId, targetId: candidate?.targetId,
    enabled: studyTimeEnabled && currentCard.ready && Boolean(candidate && content) && !loading && !terminal && !submitting && !choiceOpen });
  const waitingForCard = loading || Boolean(candidate && !currentCard.displayReady && !currentCard.failed);
  const preparationFailed = failed && !candidate && !loading && !terminal;
  const sessionPresentation = { kind: "planned" as const, position: Math.min(completed, session.requestedTotal), total: session.requestedTotal, fraction: session.requestedTotal ? Math.min(completed / session.requestedTotal, 1) : 0 };
  const noteMaterial=useEntryNoteMaterial({userId,entryId:content?.entry.entryId,scope:JSON.stringify([session.sessionId,session.runGeneration,candidate?.targetId]),active:props.presentationActive!==false&&content?.entry.noteMaterial!==undefined,busy:loading||submitting});
  const presentation = content ? buildSentenceCardPresentation({ content:{...content,entry:{...content.entry,noteMaterial}}, interfaceLanguage, translationTargetLanguageCode, repeatCount: candidate?.state?.seenCount ?? 0 }) : null;
  usePresentedTrainingCard(props.presentationActive !== false && !runtime.superseded && !loading && !terminal &&
    candidate && currentCard.displayReady && content && presentation ? {
    userId, group: content.group, entry: content.entry, sessionId: session.sessionId,
    presentationIdentity: JSON.stringify([session.sessionId, session.runGeneration, candidate.targetId, candidate.direction]),
    pendingMeaning: !currentCard.ready,
    exercise: { prompt: presentation.prompt.text, answer: content.sentence.text },
    cardSide: revealed ? "back" : "front", currentCard: currentCard.context,
  } : null, props.onCurrentCardContextChange);
  const playAudio = useTrainingAudioPlayback({
    identity: JSON.stringify([userId, session.sessionId, session.runGeneration, candidate?.targetId, currentCard.context?.permitId]),
    active: props.presentationActive !== false && !runtime.superseded,
    enabled: Boolean(content?.group.header.audio && onPlayResolvedAudio) && currentCard.ready && !submitting && !props.interactionDisabled,
    resolve: signal => resolvePlatformV2Audio({
      cacheOwnerId:userId,entryId:content!.entry.entryId,sourceVersion:content!.entry.sourceVersion,
      node:{contentNodeId:content!.sentence.contentNodeId,sourceTextFingerprint:content!.sentence.sourceTextFingerprint},
      currentCard:currentCard.context??undefined,signal,
      capability:content!.group.header.audio!,text:content!.sentence.text,
    }),
    onPlay: url => onPlayResolvedAudio?.(url,content!.sentence.text),
    onError: () => setFailed(true),
  });

  if(runtime.superseded)return null;
  const presentationDisabled = props.interactionDisabled && !props.authorityRefreshing;
  const cardBusy = presentationDisabled || !currentCard.ready || submitting || choiceOpen ||
    runtime.actionRetryRequired || runtime.recoveringGrade;
  return <TrainingSessionV2Layout authorityRefreshing={props.authorityRefreshing && !submitting && !choiceOpen} approvedPresentation={true} phase={waitingForCard || translationPending ? "loading" : currentCard.failed || (failed && !candidate) ? "failure" : "ready"}
    chrome={<TrainingSessionChrome approvedPresentation={true} interfaceLanguage={interfaceLanguage} scenario="idiom" mode="word-to-definition" cardFilter="both" sessionName={props.sessionName || t.title} presentation={sessionPresentation} unlimited={props.sessionSize === "all-due-today"} onHistory={onHistory} onClose={onExit} disabled={submitting || choiceOpen} />}
    notice={!preparationFailed && failed ? <TrainingSessionNotice notice={{kind:"error",message:t.failed,retryLabel:t.retry,retryDisabled:submitting||loading,onRetry:()=>void runtime.retry()}} /> : null}
    footer={<TrainingSessionStatsFooter {...stats} interfaceLanguage={interfaceLanguage} />}>
      {candidate && !loading && currentCard.failed ? <TrainingSessionState failure title={t.failed}
        action={{ label: t.retry, onClick: currentCard.retry }} /> : null}
      <TrainingCardLoadingState key={identity} loading={waitingForCard} title={t.loading} />
      {!loading && translationPending ? <TrainingSessionState translationPending title={translationPendingCopy[interfaceLanguage]} action={{label:t.retry,onClick:()=>void runtime.retry()}} secondaryAction={{label:getUiMessages(interfaceLanguage).trainingSession.back,onClick:onExit}} /> : null}
      {preparationFailed ? <TrainingSessionState failure title={t.failed} announcement="alert"
        action={{label:t.retry,onClick:()=>void runtime.retry(true)}} /> : null}
      {!loading && terminal ? terminal === "complete" ? <TrainingCompletion sessionSize={props.sessionSize} ownerId={userId} sessionId={session.sessionId} interfaceLanguage={interfaceLanguage} completedCount={completed} onExit={onExit} onRestart={props.onRestart} onEdit={props.onEdit} pending={props.pending} startFailed={props.startFailed} /> : <TrainingSessionState title={t.empty} action={{label:getUiMessages(interfaceLanguage).trainingSession.back,onClick:onExit}} /> : null}
    {!loading && !terminal && currentCard.displayReady && candidate && content && presentation ? choiceOpen ? <TrainingExerciseKnownChoice key={choiceIdentity!} targetId={candidate.targetId} entryId={candidate.entryId} sessionId={session.sessionId} family="translation" direction="recall" prompt={presentation.prompt.text} answer={content.sentence.text} language={interfaceLanguage} contentLanguage={contentLanguageCode} translationLanguage={translationTargetLanguageCode} originSide={revealed?"answer":"face"} disabled={props.interactionDisabled||submitting} onBack={()=>setChoiceIdentity(null)} onStarting={runtime.prepareExternalAcceptance} onAccepted={runtime.acceptAndAdvance} onSuperseded={runtime.replaceSession}/> : <TrainingExerciseCard currentCard={currentCard.context} entryId={content.entry.entryId} contentLanguage={contentLanguageCode} translationLanguage={translationTargetLanguageCode} key={`${session.sessionId}:${candidate.targetKey}`} presentation={presentation} interfaceLanguage={interfaceLanguage} revealed={revealed} onReveal={() => setRevealed(true)} busy={cardBusy} onGrade={(result) => {if(!props.interactionDisabled&&currentCard.ready&&!choiceOpen)void runtime.grade(result);}} mediaIdentity={JSON.stringify([session.sessionId, session.runGeneration, candidate.targetKey])} mediaReady={!props.interactionDisabled && currentCard.ready} onPlayAudio={content.group.header.audio && onPlayResolvedAudio ? trigger => {void playAudio(trigger);} : undefined} onOpenDetails={onOpenDetails ? () => onOpenDetails({ group: content.group, entry: content.entry, ...(currentCard.context ? { currentCard: currentCard.context } : {}) }) : undefined} secondaryActions={<TrainingCardSecondaryActions reportAction={trainingCardReportAction({
            group: content.group, entry: content.entry, interfaceLanguage, disabled: cardBusy,
            target: {
              kind: "content-node", entryId: content.entry.entryId, nodeKind: "example",
              contentNodeId: content.sentence.contentNodeId,
              sourceTextFingerprint: content.sentence.sourceTextFingerprint,
            },
          })}>
            {candidate ? <TrainingExcludeAction language={interfaceLanguage} disabled={cardBusy} onClick={() => setChoiceIdentity(`${session.sessionId}:${candidate.targetId}`)} onChooseKnown={() => setChoiceIdentity(`${session.sessionId}:${candidate.targetId}`)} /> : null}</TrainingCardSecondaryActions>} /> : null}
  </TrainingSessionV2Layout>;
}
