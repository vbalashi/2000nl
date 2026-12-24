"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { PendingLabel, ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import React from 'react';
import {ArrowLeft,ArrowRight,LogOut} from 'lucide-react';
import {DirectionCard} from '@/components/practice/builder/DirectionCard';
import {getUiMessages} from '@/lib/uiMessages';
import {platformV2Message} from '@/lib/platform/platformV2ClientI18n';
import type {OnboardingLanguage} from '@/lib/onboardingI18n';
import {fetchExerciseChoice,saveExerciseChoice,type ExerciseChoiceSnapshot,type ExerciseChoiceRequest,type ExerciseDirection} from '@/lib/platform/exerciseChoiceClient';
import {TrainingKnownDirection} from './TrainingKnownDirection';
import {TrainingCardShell,trainingStageClassName} from './TrainingCardTemplates';
import approved from '../approvedTrainingCard.module.css';
import builder from '../pilot/approvedTrainingBuilder.module.css';
import s from './TrainingKnownChoice.module.css';
type Props={targetId:string;entryId:string;sessionId:string;family:'idiom'|'translation';direction:ExerciseDirection;prompt:string;answer:string;language:OnboardingLanguage;contentLanguage:string;translationLanguage?:string;disabled?:boolean;originSide:'face'|'answer';onBack:()=>void;onStarting:()=>void;onAccepted:()=>Promise<void>;onSuperseded:()=>void};
export function TrainingExerciseKnownChoice(p:Props){
 const messages=getUiMessages(p.language),t=messages.trainingSession.knownChoice;
 const directionLabel=(d:ExerciseDirection)=>messages.trainingHistory.exercises[d==='recall'?'translation':d==='direct'?'idiomDirect':'idiomReverse'];
 const [snapshot,setSnapshot]=React.useState<ExerciseChoiceSnapshot|null>(null),[known,setKnown]=React.useState<ExerciseDirection[]>([]),[error,setError]=React.useState<'loadFailed'|'failed'|'conflict'|null>(null),[busy,setBusy]=React.useState(false),[done,setDone]=React.useState(false);
 const frozen=React.useRef<ExerciseChoiceRequest|null>(null),accepted=React.useRef(false),running=React.useRef(false),mounted=React.useRef(true);
 const next=React.useRef<HTMLButtonElement>(null);
 React.useEffect(()=>{mounted.current=true;void fetchExerciseChoice(p.targetId).then(value=>{if(!mounted.current)return;if(value.entryId!==p.entryId||value.family!==p.family||value.direction!==p.direction)throw new Error('mismatch');setSnapshot(value);setKnown([...new Set([...Object.keys(value.marks) as ExerciseDirection[],p.direction])]);next.current?.focus({preventScroll:true});}).catch(()=>{if(mounted.current)setError('loadFailed');});return()=>{mounted.current=false;};},[p.targetId,p.entryId,p.family,p.direction]);
 const submit=async()=>{if(running.current||done||!snapshot||p.disabled||error==='conflict')return;running.current=true;setBusy(true);setError(null);p.onStarting();frozen.current??={targetId:p.targetId,trainingSessionId:p.sessionId,knownDirections:known,revision:snapshot.revision,clientEventId:crypto.randomUUID()};try{if(!accepted.current){await saveExerciseChoice(frozen.current,p.entryId);accepted.current=true;}if(mounted.current){await p.onAccepted();if(mounted.current)setDone(true);}}catch(e){if(mounted.current){if(e instanceof Error&&e.message==='training_session_superseded')p.onSuperseded();else setError(e instanceof Error&&e.message==='training_known_choice_conflict'?'conflict':'failed');}}finally{running.current=false;if(mounted.current)setBusy(false);}};
 const backDisabled = busy || p.disabled || (Boolean(frozen.current) && error !== 'conflict') || accepted.current;
 useBackLayer(true, () => {
   if (!backDisabled && !running.current) p.onBack();
 });
 const directions:ExerciseDirection[]=p.family==='idiom'?['direct','reverse']:['recall'];
 return <section className={trainingStageClassName()} data-side={p.originSide} aria-label={t.choiceLabel}>
  <TrainingCardShell answerVisible={p.originSide==='answer'} contentLabel={platformV2Message(p.language,'senseCard.training.content')} scrollMoreLabel={platformV2Message(p.language,'senseCard.scroll.more')}><div className={s.body}><div className={s.content}>
   <LogOut size={40} strokeWidth={1.4} className={s.icon} aria-hidden="true"/>
   {!snapshot&&!error?<div className="w-full min-h-12"><DelayedReadNotice><ReadPlaceholder label={t.loading} multiline/></DelayedReadNotice></div>:null}
   {snapshot?<div className={s.cards} data-single={directions.length===1}>{directions.map(d=>{
    const isKnown=known.includes(d),reverse=d==='reverse',label=directionLabel(d);
    return <TrainingKnownDirection key={d} label={label} initiallyKnown={Object.hasOwn(snapshot.marks,d)} known={isKnown}
     knownLabel={t.known} learningLabel={t.learning} actionLabel={isKnown?t.returnToLearning:t.markKnown}
     disabled={busy||Boolean(p.disabled)||Boolean(frozen.current)}
     onToggle={()=>setKnown(current=>isKnown?current.filter(v=>v!==d):[...current,d])}>
     <DirectionCard label={label} labelIcon={reverse?<ArrowLeft size={14} className="rtl:-scale-x-100"/>:<ArrowRight size={14} className="rtl:-scale-x-100"/>} selected={false} prompt={reverse?p.answer:p.prompt} answer={reverse?p.prompt:p.answer} promptLanguage={p.family==='translation'?p.translationLanguage:p.contentLanguage} answerLanguage={p.contentLanguage} classes={{card:s.preview,heading:`${builder.directionHeading} ${s.heading}`,headingLabel:builder.directionHeadingLabel,check:'hidden',prompt:builder.prompt,arrow:`${builder.directionArrow} ${s.arrow}`,answer:builder.answer}}/>
    </TrainingKnownDirection>;
   })}</div>:null}
   {error?<p role="alert" className={s.error}>{t[error]}</p>:null}</div>
   </div></TrainingCardShell>
  <footer data-testid="training-sense-card-dock" className={s.dock}><div className={s.dockPrimary} style={{height:76}}><button ref={next} type="button" className={`${approved.primary} ${s.next}`} disabled={!snapshot||busy||done||p.disabled||error==='conflict'} onClick={()=>void submit()}><PendingLabel pending={busy}>{t.next}</PendingLabel></button></div><button type="button" className={`${s.link} ${s.back}`} disabled={backDisabled} onClick={p.onBack}>{t.back}</button></footer>
 </section>;
}
