"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTrainingOperationScope } from "./useTrainingOperationScope";
import { useQueuedTrainingGradeTransition } from "./useQueuedTrainingGradeTransition";
import { readPendingTrainingGrade, type PendingTrainingGrade, type TrainingGradeDelivery, type TrainingGradeLane } from "@/lib/training/trainingGradeOutbox";
import type { TrainingCardReservation } from "./v2/useCurrentTrainingCard";
import type { CurrentTrainingCardPermit } from "@/lib/platform/trainingCurrentCardClient";
import { dailyExerciseLimitReached } from "@/lib/training/dailyExerciseAllowance";
import { PlatformTrainingActionError } from "@/lib/platform/platformV2TrainingActionClient";
import { useTrainingExerciseProgress } from "./useTrainingExerciseProgress";
import type { TrainingSessionProgress } from "@/lib/training/sessionLifecycle";
import type { PlatformTrainingExerciseReviewResultV2 } from "../../../../packages/shared/types/platformV2";
import type { TrainingOperation } from "@/lib/training/trainingOperationScope";
import { beginTrainingUserTransition, createTrainingTransitionId, finishTrainingUserTransition, measureTrainingTransitionStage, type TrainingTransitionStage } from "@/lib/training/trainingTransitionTiming";

type Candidate = {targetId:string;targetKey:string;entryId:string};
type Ready<C> = C & { status: "ready"; ordinal: number };
type PresentedExercise = { targetId: string; preparationIdentity: string };
type GradeAdvance = {
  operation: TrainingOperation;
  commit: () => number;
  successor: PresentedExercise;
};
export type ExerciseLookahead<C, T> = {
  userId: string;
  lane: TrainingGradeLane;
  prepare: (current: C, signal: AbortSignal) =>
    Promise<{ candidate: Ready<C>; content: T; permit: CurrentTrainingCardPermit } | null>;
  createGrade: (candidate: C, result: PlatformTrainingExerciseReviewResultV2, eventId: string) => PendingTrainingGrade["request"];
};
type UnavailableReason = "projection-missing" | "dictionary-access-revoked" | "entry-not-found" | "pair-excluded";
export type ExerciseNext<C> = (C & {status:"ready";ordinal:number})
  | {status:"completed"|"exhausted"|"superseded"|"not-member";completedActions?:number}
  | {status:"unavailable";targetId:string;reason:UnavailableReason};
export type ExercisePreparation<T> = {state:"ready";content:T}
  | {state:"translation-pending"|"translation-unavailable"}
  | {state:Exclude<UnavailableReason,"pair-excluded">};
export type TrainingExerciseAdapter<C,T> = {
  next: (signal:AbortSignal)=>Promise<ExerciseNext<C>>;
  capturePreparation: ()=> (candidate:C,signal:AbortSignal,force:boolean)=>Promise<ExercisePreparation<T>>;
  markUnavailable: (targetId:string,reason:UnavailableReason)=>Promise<unknown>;
  act: (candidate:C,result:PlatformTrainingExerciseReviewResultV2,eventId:string)=>Promise<unknown>;
  timing: {selection:TrainingTransitionStage;preparation:TrainingTransitionStage};
};

/** Shared exercise lifecycle. Content/target models and transport remain adapters.
 * An exact reserved successor can display after durable storage. The normal
 * path waits for acceptance; retries reuse the original event ID. */
export function useTrainingExerciseSession<C extends Candidate,T>(input:{
  identity:string;
  preparationIdentity:string;
  session:{sessionId:string;completedActions:number;plannedTotal:number;members?:Array<{targetId:string;consumedAt:string|null;unavailableAt:string|null}>};
  adapter:TrainingExerciseAdapter<C,T>;
  lookahead?: ExerciseLookahead<C, T>;
  limitSpeculation?: boolean;
  onProgress?: (progress:TrainingSessionProgress)=>void;
  onSuperseded:()=>void;
}) {
  const operations=useTrainingOperationScope(input.identity);
  const callbacks=useRef(input);
  useLayoutEffect(()=>{callbacks.current=input;});
  const [candidate,setCandidate]=useState<Ready<C>|null>(null);
  const [content,setContent]=useState<T|null>(null);
  const [revealed,setRevealed]=useState(false);
  const [loading,setLoading]=useState(false);
  const [submitting,setSubmitting]=useState(false);
  const [failed,setFailed]=useState(false);
  const [superseded,setSuperseded]=useState(false);
  const [pendingEntryId,setPendingEntryId]=useState<string|null>(null);
  const [pendingIdentity,setPendingIdentity]=useState(input.preparationIdentity);
  const [terminal,setTerminal]=useState<"complete"|"empty"|null>(input.session.plannedTotal===0 ? input.session.completedActions>0 ? "complete" : "empty" : null);
  const {completed,prepareAcceptance,finish}=useTrainingExerciseProgress(input.session,input.onProgress);
  const retired=useRef(false),busy=useRef(false),trailingRead=useRef(false);
  const activeLoad=useRef<TrainingOperation|null>(null);
  const transition=useRef<string|null>(null);
  const intent=useRef<{candidate:C;result:PlatformTrainingExerciseReviewResultV2;eventId:string;commit:()=>number}|null>(null);
  const [actionRetryRequired,setActionRetryRequired]=useState(false);
  const [reservation, setReservation] = useState<TrainingCardReservation>();
  const displayedSuccessor = useRef<PresentedExercise | null>(null);
  const prepared = useRef<{
    predecessor: string;
    operation: TrainingOperation;
    successor: NonNullable<Awaited<ReturnType<ExerciseLookahead<C, T>["prepare"]>>>;
  } | null>(null);
  const { queue, resetPresentation, retryDelivery } = useQueuedTrainingGradeTransition({
    userId: input.lookahead?.userId ?? "",
    sessionId: input.session.sessionId,
    enabled: Boolean(input.lookahead),
    lane: input.lookahead?.lane,
    onReceipt: settleGrade,
  });
  const externalAcceptance=useRef<{targetId:string;commit:()=>number}|null>(null);
  const endTransition=useCallback((outcome:string)=>{
    if(transition.current)finishTrainingUserTransition(transition.current,outcome);
    transition.current=null;
  },[]);
  const replaceSession=useCallback(()=>{
    if(retired.current)return;
    retired.current=true;operations.reset();resetPresentation();setReservation(undefined);intent.current=null;activeLoad.current=null;trailingRead.current=false;
    displayedSuccessor.current = null;
    endTransition("session-superseded");
    setSuperseded(true);setCandidate(null);setContent(null);setLoading(false);setSubmitting(false);setFailed(false);setPendingEntryId(null);setActionRetryRequired(false);
    callbacks.current.onSuperseded();
  },[operations,endTransition,resetPresentation]);

  const loadNext=useCallback(async(force=false,recovery=false)=>{
    if(retired.current||intent.current)return;
    if(recovery && activeLoad.current?.isCurrent()){trailingRead.current=true;return;}
    trailingRead.current=false;
    operations.cancel("lookahead");
    prepared.current = null;
    displayedSuccessor.current = null;
    setReservation(undefined);
    const operation=operations.begin("selection");activeLoad.current=operation;
    const adapter=callbacks.current.adapter;
    const preparationIdentity=callbacks.current.preparationIdentity;
    const prepare=adapter.capturePreparation();
    endTransition("cancelled");
    const transitionId=createTrainingTransitionId();transition.current=transitionId;beginTrainingUserTransition(transitionId,"continue");
    setLoading(true);setFailed(false);setTerminal(null);setCandidate(null);setContent(null);setRevealed(false);if(!recovery)setPendingEntryId(null);
    let pending=false;
    try {
      for(let attempt=0;attempt<8;attempt++){
        const next=await measureTrainingTransitionStage(transitionId,adapter.timing.selection,()=>adapter.next(operation.signal));
        if(!operation.isCurrent())return;
        if(next.status==="superseded"){replaceSession();return;}
        if(next.status==="ready"){
          const loaded=await measureTrainingTransitionStage(transitionId,adapter.timing.preparation,()=>prepare(next,operation.signal,force));
          if(!operation.isCurrent())return;
          if(loaded.state==="ready"){setCandidate(next);setContent(loaded.content);return;}
          if(loaded.state==="translation-pending"){pending=true;setPendingIdentity(preparationIdentity);setPendingEntryId(next.entryId);endTransition("content-pending");return;}
          if(loaded.state==="translation-unavailable"){setFailed(true);endTransition("error-translation-unavailable");return;}
          await adapter.markUnavailable(next.targetId,loaded.state);
          if(!operation.isCurrent())return;
          continue;
        }
        if(next.status==="unavailable"){
          await adapter.markUnavailable(next.targetId,next.reason);
          if(!operation.isCurrent())return;
          continue;
        }
        if(next.status==="completed"||next.status==="exhausted"){
          const count=finish({...next,status:next.status});setTerminal(count>0?"complete":"empty");endTransition(`terminal-${next.status}`);return;
        }
        setFailed(true);endTransition(`error-${next.status}`);return;
      }
      setFailed(true);endTransition("error-retries-exhausted");
    }catch(cause){
      if(!operation.isCurrent())return;
      if(cause instanceof Error&&cause.message==="training_session_superseded"){replaceSession();return;}
      setFailed(true);endTransition("error-request");
    }finally{
      if(operation.isCurrent()){
        activeLoad.current=null;setLoading(false);
        if(!pending)setPendingEntryId(null);
        if(pending&&trailingRead.current)void loadNext(false,true);
      }
    }
  },[operations,endTransition,finish,replaceSession]);
  function settleGrade(
    receipt: Exclude<TrainingGradeDelivery, { kind: "pending" }>,
    advance: GradeAdvance | null,
  ) {
    const { request } = receipt.grade;
    if (retired.current || request.actionId !== "review-exercise") return;
    if (receipt.kind === "accepted") {
      if (advance?.operation.isCurrent()) {
        advance.commit();
        // The same action can outlive a language change or a new selection.
        // Only release the exact successor that still owns the reservation.
        if (displayedSuccessor.current === advance.successor &&
            callbacks.current.preparationIdentity === advance.successor.preparationIdentity) {
          setReservation(current => current ? { ...current, waitingForPreviousGrade: false } : current);
        } else {
          void loadNext();
        }
        return;
      }
      // A replay can arrive before selection, while the old card is visible,
      // or after the resumed run already loaded the server's next card.
      if (candidate?.targetId === request.target.targetId) prepareAcceptance(request.target.targetId)();
      else if (candidate) return;
    } else if (receipt.code === "training_session_superseded") {
      replaceSession();
      return;
    } else if (receipt.code === dailyExerciseLimitReached && !advance) {
      return;
    } else if (!advance && candidate && candidate.targetId !== request.target.targetId) {
      return;
    }
    void loadNext();
  }

  const prepareSuccessor = useCallback(() => {
    const lookahead = callbacks.current.lookahead;
    if (input.limitSpeculation || !lookahead || !candidate || retired.current) return;
    const operation = operations.begin("lookahead");
    prepared.current = null;
    void lookahead.prepare(candidate, operation.signal).then(successor => {
      if (successor && operation.isCurrent() && callbacks.current.preparationIdentity === input.preparationIdentity) {
        prepared.current = { predecessor: candidate.targetId, operation, successor };
      }
    }).catch(() => undefined); // A missing reservation uses normal selection after the grade.
    return () => {
      if (operation.isCurrent()) operations.cancel("lookahead");
    };
  }, [candidate, input.limitSpeculation, input.preparationIdentity, operations]);

  useEffect(()=>{if(candidate&&content)endTransition("ready");},[candidate,content,endTransition]);
  useEffect(()=>{
    retired.current=false;busy.current=false;intent.current=null;externalAcceptance.current=null;trailingRead.current=false;
    resetPresentation();displayedSuccessor.current=null;setReservation(undefined);
    setSuperseded(false);setSubmitting(false);setActionRetryRequired(false);
    return ()=>{operations.reset();activeLoad.current=null;trailingRead.current=false;endTransition("cancelled");};
  },[input.identity,operations,endTransition,resetPresentation]);
  useEffect(()=>{
    void loadNext();
    return ()=>{operations.cancel("selection");activeLoad.current=null;trailingRead.current=false;endTransition("cancelled");};
  },[input.identity,input.preparationIdentity,loadNext,operations,endTransition]);

  // An authoritative snapshot can retire the visible member after another client
  // changes progress. Preserve a still-valid revealed turn; reload only that member.
  useEffect(()=>{
    if(!candidate || submitting || reservation?.waitingForPreviousGrade || retired.current)return;
    const members=input.session.members;
    const member=members?.find(item=>item.targetId===candidate.targetId);
    if(members && ((member && (member.consumedAt || member.unavailableAt)) || (!member && members.length>0))){
      intent.current=null;setActionRetryRequired(false);void loadNext();
    }
  },[candidate,input.session.members,submitting,reservation?.waitingForPreviousGrade,loadNext]);

  const performIntent=useCallback(async()=>{
    const request=intent.current;
    if(!request||busy.current||retired.current)return;
    const operation=operations.begin("action");busy.current=true;setSubmitting(true);setFailed(false);
    try{
      await callbacks.current.adapter.act(request.candidate,request.result,request.eventId);
      if(!operation.isCurrent())return;
      intent.current=null;setActionRetryRequired(false);request.commit();
      await loadNext();
    }catch(cause){
      if(!operation.isCurrent())return;
      if(cause instanceof Error&&cause.message==="training_session_superseded"){replaceSession();return;}
      if(cause instanceof PlatformTrainingActionError && cause.message===dailyExerciseLimitReached){
        intent.current=null;setActionRetryRequired(false);return;
      }
      if(cause instanceof PlatformTrainingActionError && cause.status===409 && cause.message==="training_exercise_not_available"){
        intent.current=null;setActionRetryRequired(false);await loadNext();return;
      }
      setFailed(true);setActionRetryRequired(true);
    }finally{if(operation.isCurrent()){busy.current=false;setSubmitting(false);}}
  },[operations,loadNext,replaceSession]);
  const grade=useCallback(async(result:PlatformTrainingExerciseReviewResultV2)=>{
    if(!candidate||!content||busy.current||retired.current||intent.current)return;
    const request = { candidate: structuredClone(candidate), result, eventId: crypto.randomUUID(), commit: prepareAcceptance(candidate.targetId) };
    const lookahead = callbacks.current.lookahead;
    if (lookahead) {
      const operation = operations.begin("action");
      const transitionId = createTrainingTransitionId();
      busy.current = true;
      setSubmitting(true);
      try {
        const queued = await queue({
          cardKey: candidate.targetId,
          canQueueCurrent: false,
          queueWithoutSuccessor: callbacks.current.limitSpeculation,
          reservation: undefined,
          createGrade: () => ({ request: lookahead.createGrade(request.candidate, result, request.eventId), transitionId }),
          prepareSuccessor: () => {
            const ready = prepared.current;
            if (callbacks.current.limitSpeculation || ready?.predecessor !== candidate.targetId || !ready.operation.isCurrent() ||
                Date.parse(ready.successor.permit.expiresAt) <= Date.now()) return null;
            const successor = {
              targetId: ready.successor.candidate.targetId,
              preparationIdentity: callbacks.current.preparationIdentity,
            };
            return {
              advance: { operation, commit: request.commit, successor },
              isCurrent: () => operation.isCurrent() && ready.operation.isCurrent() &&
                callbacks.current.preparationIdentity === successor.preparationIdentity,
              present: () => {
                const { candidate: next, content: nextContent, permit } = ready.successor;
                prepared.current = null;
                displayedSuccessor.current = successor;
                endTransition("cancelled");
                setFailed(false);
                setRevealed(false);
                setCandidate(next);
                setContent(nextContent);
                setReservation({ permit, waitingForPreviousGrade: true, retryDelivery });
              },
            };
          },
        });
        if (queued || !operation.isCurrent()) return;
      } finally {
        if (operation.isCurrent()) { busy.current = false; setSubmitting(false); }
      }
    }
    intent.current=request;
    await performIntent();
  },[candidate,content,performIntent,prepareAcceptance,operations,queue,endTransition,retryDelivery]);
  const retry=useCallback(async(force=false)=>{
    if(intent.current)await performIntent();else await loadNext(force);
  },[performIntent,loadNext]);
  const prepareExternalAcceptance=useCallback(()=>{
    if(candidate && externalAcceptance.current?.targetId!==candidate.targetId){
      externalAcceptance.current={targetId:candidate.targetId,commit:prepareAcceptance(candidate.targetId)};
    }
  },[candidate,prepareAcceptance]);
  const acceptAndAdvance=useCallback(async()=>{
    if(retired.current||!candidate)return;
    const commit=externalAcceptance.current?.commit??prepareAcceptance(candidate.targetId);
    externalAcceptance.current=null;commit();await loadNext();
  },[candidate,prepareAcceptance,loadNext]);
  const pendingGrade = input.lookahead && readPendingTrainingGrade(input.lookahead.userId, input.lookahead.lane);
  const recoveringGrade = pendingGrade && pendingGrade.request.trainingSessionId === input.session.sessionId;
  return {reservation,prepareSuccessor,recoveringGrade:Boolean(recoveringGrade),candidate,content,setContent,revealed,setRevealed,loading,submitting,failed,setFailed,
    superseded,pendingEntryId:pendingIdentity===input.preparationIdentity?pendingEntryId:null,terminal,completed,actionRetryRequired,loadNext,retry,grade,prepareExternalAcceptance,acceptAndAdvance,replaceSession,operations};
}


// Reservation failures go back through authoritative selection. Without a
// reservation, current-card retry remains owned by the renderer.
export function useTrainingExerciseLookahead(
  { reservation, loadNext, prepareSuccessor }: {
    reservation: TrainingCardReservation | undefined;
    loadNext: () => Promise<void>;
    prepareSuccessor: () => (() => void) | undefined;
  },
  { ready, failed }: { ready: boolean; failed: boolean },
) {
  useEffect(() => {
    if (reservation && !reservation.waitingForPreviousGrade && failed) void loadNext();
  }, [reservation, failed, loadNext]);
  useEffect(() => {
    if (ready) return prepareSuccessor();
  }, [ready, prepareSuccessor]);
}
