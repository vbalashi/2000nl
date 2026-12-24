"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { PendingLabel, ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import React from "react";
import { LogOut } from "lucide-react";
import { DirectionCard } from "@/components/practice/builder/DirectionCard";
import { getUiMessages } from "@/lib/uiMessages";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { fetchMeaningProgress } from "@/lib/platform/meaningProgressClient";
import { saveTrainingKnownChoice } from "@/lib/platform/trainingKnownChoiceClient";
import type { MeaningLearningProgress } from "../../../../../packages/shared/types/meaningLearningProgress";
import { meaningDirections, type MeaningDirection, type TrainingKnownChoiceRequest } from "../../../../../packages/shared/types/trainingKnownChoice";
import { TrainingKnownDirection } from "./TrainingKnownDirection";
import { TrainingCardShell, trainingStageClassName, useCompactAnswerLayout } from "./TrainingCardTemplates";
import approved from "../approvedTrainingCard.module.css";
import builder from "../pilot/approvedTrainingBuilder.module.css";
import s from "./TrainingKnownChoice.module.css";

type Props = {
  entryId: string; displayedEntryId?: string; sessionId: string; direction: MeaningDirection; headword: string; definition: string;
  language: OnboardingLanguage; contentLanguage: string; disabled?: boolean; dockHeight?: number; originSide?: "face"|"answer";
  onBack: () => void; onAccepted: () => Promise<void>; onPendingChange?: (pending: boolean, token: object) => void;
  onStarting?: () => void;
  suspended?: boolean;
  onConflict?: () => void;
};
/** Local draft only. Freeze one complete intent at submission, including retries. */
export function TrainingKnownChoice({entryId, displayedEntryId, suspended, onConflict, sessionId, direction, headword, definition, language, contentLanguage, disabled=false, dockHeight=76, originSide="face", onBack, onAccepted, onPendingChange, onStarting}: Props) {
  const t=getUiMessages(language).trainingSession.knownChoice;
  const [progress,setProgress]=React.useState<MeaningLearningProgress|null>(null);
  const [known,setKnown]=React.useState<MeaningDirection[]>([]);
  const [error,setError]=React.useState<"loadFailed"|"failed"|"conflict"|null>(null);
  const [busy,setBusy]=React.useState(false);
  const [handedOff,setHandedOff]=React.useState(false);
  const handoffRef=React.useRef(false);
  const frozen=React.useRef<TrainingKnownChoiceRequest|null>(null), accepted=React.useRef(false), running=React.useRef(false);
  const mounted=React.useRef(true);
  const nextRef=React.useRef<HTMLButtonElement>(null);
  const lastFocused=React.useRef<HTMLElement|null>(null);
  const wasDisabled=React.useRef(disabled);
  React.useLayoutEffect(()=>{
    if(wasDisabled.current&&!disabled&&document.activeElement===document.body&&lastFocused.current?.isConnected){
      lastFocused.current.focus({preventScroll:true});
    }
    wasDisabled.current=disabled;
  },[disabled]);
  React.useEffect(()=>{
    mounted.current=true;
    const controller=new AbortController();
    void fetchMeaningProgress(entryId,controller.signal).then(value=>{
      if(controller.signal.aborted)return;
      if (unavailablePhase(value, direction)) {
        setError("conflict");
        return;
      }
      setProgress(value);
      setKnown(meaningDirections.filter(d=>d===direction||isDirectionKnown(value,d)));
      nextRef.current?.focus({preventScroll:true});
    }).catch(()=>{if(!controller.signal.aborted)setError("loadFailed");});
    return ()=>{mounted.current=false;controller.abort();};
  },[entryId,direction]);
  const submit=async()=>{
    if(running.current||handoffRef.current||!progress||disabled||error==="conflict")return;
    running.current=true;setBusy(true);setError(null);
    const token={};onPendingChange?.(true,token);onStarting?.();
    frozen.current ??= {
      entryId, displayedEntryId, trainingSessionId: sessionId, currentDirection: direction,
      knownDirections: known, revision: progress.revision, clientEventId: crypto.randomUUID(),
    };
    try{
      if(!accepted.current){await saveTrainingKnownChoice(frozen.current);accepted.current=true;}
      if(mounted.current){await onAccepted();handoffRef.current=true;if(mounted.current)setHandedOff(true);}
    } catch (cause) {
      if (mounted.current) {
        const conflict = !accepted.current && cause instanceof Error && cause.message === "training_known_choice_conflict";
        setError(conflict ? "conflict" : "failed");
        if (conflict) onConflict?.();
      }
    }
    finally{running.current=false;onPendingChange?.(false,token);if(mounted.current)setBusy(false);}
  };
  // An uncertain write must be reconciled with the same intent, not silently cancelled.
  const frozenUncertain=Boolean(frozen.current)&&!accepted.current&&error!=="conflict";
  const backDisabled = busy || disabled || frozenUncertain || accepted.current;
  useBackLayer(true, () => {
    if (!backDisabled && !running.current && !suspended) onBack();
  });
  if (suspended) return null;
  return <section className={trainingStageClassName()} data-side={originSide} aria-label={t.choiceLabel} onFocusCapture={event=>{lastFocused.current=event.target as HTMLElement;}} onBlurCapture={event=>{
    if(event.relatedTarget instanceof Node&&!event.currentTarget.contains(event.relatedTarget))lastFocused.current=null;
  }}>
    <TrainingCardShell answerVisible={originSide==="answer"} contentLabel={platformV2Message(language,"senseCard.training.content")} scrollMoreLabel={platformV2Message(language,"senseCard.scroll.more")}>
      <KnownChoiceBody originSide={originSide} label={platformV2Message(language,"senseCard.training.content")}>
        <div className={s.content}>
        <LogOut size={40} strokeWidth={1.4} className={s.icon} aria-hidden="true"/>
        {!progress&&!error?<div className="w-full min-h-12"><DelayedReadNotice><ReadPlaceholder label={t.loading} multiline/></DelayedReadNotice></div>:null}
        {progress?<div className={s.cards}>{meaningDirections.map(d=>{
          const isKnown=known.includes(d),direct=d==="word-to-definition";
          const label=direct?t.direct:t.reverse;
          const unavailable = unavailablePhase(progress, d);
          return <TrainingKnownDirection key={d} label={label} initiallyKnown={isDirectionKnown(progress,d)} known={isKnown}
            unavailableLabel={unavailable && platformV2Message(language, `senseCard.state.${unavailable}`)}
            knownLabel={t.known} learningLabel={t.learning} actionLabel={isKnown?t.returnToLearning:t.markKnown}
            disabled={busy||disabled||Boolean(frozen.current)}
            onToggle={()=>setKnown(current=>isKnown?current.filter(value=>value!==d):[...current,d])}>
            <DirectionCard label={label} selected={false} prompt={direct?headword:definition} answer={direct?definition:headword} promptLanguage={contentLanguage} answerLanguage={contentLanguage}
              classes={{card:s.preview,heading:`${builder.directionHeading} ${s.heading}`,headingLabel:builder.directionHeadingLabel,check:"hidden",prompt:builder.prompt,arrow:`${builder.directionArrow} ${s.arrow}`,answer:builder.answer}}/>
          </TrainingKnownDirection>;
        })}</div>:null}
        {error?<p role="alert" className={s.error}>{t[error]}</p>:null}
        </div>
      </KnownChoiceBody>
    </TrainingCardShell>
    <footer data-testid="training-sense-card-dock" className={s.dock}>
      <div className={s.dockPrimary} style={{height:dockHeight}}>
      <button type="button" ref={nextRef} className={`${approved.primary} ${s.next}`} disabled={!progress||busy||handedOff||disabled||error==="conflict"} onClick={()=>void submit()}><PendingLabel pending={busy}>{t.next}</PendingLabel></button></div>
      <button type="button" className={`${s.link} ${s.back}`} disabled={backDisabled} onClick={onBack}>{t.back}</button>
    </footer>
  </section>;
}

function unavailablePhase(progress: MeaningLearningProgress, direction: MeaningDirection) {
  const phase = progress.directions.find(state => state.cardTypeId === direction)?.phase;
  return phase === "hidden" || phase === "frozen" ? phase : undefined;
}

function isDirectionKnown(progress: MeaningLearningProgress, direction: MeaningDirection) {
  // The RPC replaces the entire set. Keep actual marks on unavailable directions unchanged.
  const mark = progress.directions.find(state => state.cardTypeId === direction)?.knownMarkId;
  return Boolean(mark || (progress.exclusionId && !unavailablePhase(progress, direction)));
}

function KnownChoiceBody({originSide,label,children}: {originSide:"face"|"answer"; label:string; children:React.ReactNode}) {
  const compact=useCompactAnswerLayout();
  const regularAnswer=originSide==="answer"&&!compact;
  return <div className={s.body} data-testid={regularAnswer?"training-answer-scroll":undefined}
    data-reading-layout={regularAnswer?"regular":undefined} role={regularAnswer?"region":undefined}
    aria-label={regularAnswer?label:undefined} tabIndex={regularAnswer?0:undefined}>{children}</div>;
}
