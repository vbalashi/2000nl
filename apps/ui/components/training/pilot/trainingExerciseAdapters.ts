import type { MutableRefObject } from "react";
import { readCurrentTrainingCard, type CurrentTrainingCardContext, type CurrentTrainingCardPermit } from "@/lib/platform/trainingCurrentCardClient";
import { buildIdiomExerciseActionRequest,fetchNextPlatformV2IdiomTrainingSessionExercise,markPlatformV2IdiomTrainingSessionMemberUnavailable,performPlatformV2IdiomExerciseAction,reserveNextIdiomTrainingCard } from "@/lib/platform/platformV2IdiomExerciseClient";
import { buildTranslationExerciseActionRequest,fetchNextPlatformV2TranslationTrainingSessionExercise,markPlatformV2TranslationTrainingSessionMemberUnavailable,performPlatformV2TranslationExerciseAction,reserveNextTranslationTrainingCard } from "@/lib/platform/platformV2TranslationExerciseClient";
import { loadIdiomExerciseContent } from "@/lib/training/idiomExerciseLoader";
import { resolveIdiomExerciseContent,type IdiomExerciseContent } from "@/lib/training/idiomExerciseContent";
import { loadSentenceExerciseContent } from "@/lib/training/sentenceExerciseLoader";
import { resolveSentenceExerciseContent,type SentenceExerciseContent } from "@/lib/training/sentenceExerciseContent";
import type { PlatformIdiomExerciseCandidateV2,PlatformTranslationExerciseCandidateV2 } from "../../../../../packages/shared/types/platformV2";
import type { ExerciseLookahead, ExercisePreparation, TrainingExerciseAdapter } from "../useTrainingExerciseSession";
type Input={userId:string;sessionId:string;contentLanguageCode:string;translationTargetLanguageCode:string|null;readPermit:MutableRefObject<{targetId:string;context:CurrentTrainingCardContext}|null>};
export function idiomExerciseAdapter(input:Input):TrainingExerciseAdapter<PlatformIdiomExerciseCandidateV2,IdiomExerciseContent>{
  return {
    timing:{selection:"idiom.session-next",preparation:"idiom.content-lookup"},
    next:()=>fetchNextPlatformV2IdiomTrainingSessionExercise(input.userId,input.sessionId),
    capturePreparation:()=>{
      const permit=input.readPermit.current;
      return async(candidate,signal)=>{
        if(!permit||permit.targetId!==candidate.targetId)return loadIdiomExerciseContent({candidate,contentLanguageCode:input.contentLanguageCode,translationTargetLanguageCode:input.translationTargetLanguageCode,signal});
        const payload=await readCurrentTrainingCard(input.userId,{...permit.context,entryId:candidate.entryId,cardTypeId:"word-to-definition",contentLanguageCode:input.contentLanguageCode,translationTargetLanguageCode:input.translationTargetLanguageCode},signal);
        const group=payload.groups.find(item=>item.entries.some(entry=>entry.kind==="sense-card"&&entry.entryId===candidate.entryId));
        const content=group&&resolveIdiomExerciseContent(candidate,group);
        return content?{state:"ready",content}:{state:"projection-missing"};
      };
    },
    markUnavailable:(targetId,reason)=>markPlatformV2IdiomTrainingSessionMemberUnavailable(input.userId,input.sessionId,targetId,reason),
    act:(candidate,reviewResult,clientEventId)=>performPlatformV2IdiomExerciseAction({trainingSessionId:input.sessionId,candidate,reviewResult,clientEventId},input.userId),
  };
}
function exerciseLookahead<Candidate extends { targetId: string; targetKey: string; entryId: string }, Content extends { entry: { sourceVersion?: number } }>(
  input: Omit<Input, "readPermit">,
  generation: number,
  lane: ExerciseLookahead<Candidate, Content>["lane"],
  reserve: (userId: string, sessionId: string, currentTargetId: string, signal: AbortSignal) =>
    Promise<{ candidate: Candidate & { status: "ready"; ordinal: number }; permit: CurrentTrainingCardPermit; sourceVersion: number } | null>,
  load: (candidate: Candidate, signal: AbortSignal) => Promise<ExercisePreparation<Content>>,
  createGrade: ExerciseLookahead<Candidate, Content>["createGrade"],
): ExerciseLookahead<Candidate, Content> {
  return {
    userId: input.userId,
    lane,
    async prepare(current, signal) {
      const result = await reserve(input.userId, input.sessionId, current.targetId, signal);
      if (!result || result.permit.runGeneration !== generation || signal.aborted) return null;
      const loaded = await load(result.candidate, signal);
      if (loaded.state !== "ready" || loaded.content.entry.sourceVersion !== result.sourceVersion) return null;
      return { candidate: result.candidate, content: loaded.content, permit: result.permit };
    },
    createGrade,
  };
}

export function idiomExerciseLookahead(input: Omit<Input, "readPermit">, generation: number) {
  return exerciseLookahead<PlatformIdiomExerciseCandidateV2, IdiomExerciseContent>(
    input, generation, "idiom", reserveNextIdiomTrainingCard,
    (candidate, signal) => loadIdiomExerciseContent({
      candidate, contentLanguageCode: input.contentLanguageCode, translationTargetLanguageCode: input.translationTargetLanguageCode, signal,
    }),
    (candidate, reviewResult, clientEventId) =>
      buildIdiomExerciseActionRequest({ trainingSessionId: input.sessionId, candidate, reviewResult, clientEventId }),
  );
}

export function sentenceExerciseLookahead(
  input: Omit<Input, "readPermit"> & { translationTargetLanguageCode: string },
  generation: number,
) {
  return exerciseLookahead<PlatformTranslationExerciseCandidateV2, SentenceExerciseContent>(
    input, generation, "translation", reserveNextTranslationTrainingCard,
    (candidate, signal) => loadSentenceExerciseContent({
      candidate, contentLanguageCode: input.contentLanguageCode, translationTargetLanguageCode: input.translationTargetLanguageCode,
      signal, readOnly: true,
    }),
    (candidate, reviewResult, clientEventId) =>
      buildTranslationExerciseActionRequest({ trainingSessionId: input.sessionId, candidate, reviewResult, clientEventId }),
  );
}

export function sentenceExerciseAdapter(input:Input & {translationTargetLanguageCode:string}):TrainingExerciseAdapter<PlatformTranslationExerciseCandidateV2,SentenceExerciseContent>{
  return {
    timing:{selection:"next-card.selection",preparation:"next-card.lookup"},
    next:()=>fetchNextPlatformV2TranslationTrainingSessionExercise(input.userId,input.sessionId),
    capturePreparation:()=>{
      const permit=input.readPermit.current;
      return async(candidate,signal,force)=>{
        if(!permit||permit.targetId!==candidate.targetId)return loadSentenceExerciseContent({candidate,contentLanguageCode:input.contentLanguageCode,translationTargetLanguageCode:input.translationTargetLanguageCode,signal,force});
        const payload=await readCurrentTrainingCard(input.userId,{...permit.context,entryId:candidate.entryId,cardTypeId:"word-to-definition",contentLanguageCode:input.contentLanguageCode,translationTargetLanguageCode:input.translationTargetLanguageCode},signal);
        const group=payload.groups.find(item=>item.entries.some(entry=>entry.kind==="sense-card"&&entry.entryId===candidate.entryId));
        const content=group&&resolveSentenceExerciseContent(candidate,group);
        return content?{state:"ready",content}:{state:"projection-missing"};
      };
    },
    markUnavailable:(targetId,reason)=>markPlatformV2TranslationTrainingSessionMemberUnavailable(input.userId,input.sessionId,targetId,reason),
    act:(candidate,reviewResult,clientEventId)=>performPlatformV2TranslationExerciseAction({trainingSessionId:input.sessionId,candidate,reviewResult,clientEventId},input.userId),
  };
}
