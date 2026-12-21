"use client";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import {CollectionCover, collectionActivity, collectionProgress} from "./CollectionCover";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import { localizedField } from "@/lib/i18n/catalog";


import { trainingEmptyState } from "@/lib/training/availability/emptyState";
import { canContinueTrainingSession } from "@/lib/training/sessionLifecycle";
import React,{useEffect,useRef,useState} from "react";
import {FrequencyProfileIcon} from "@/components/practice/vocabulary/FrequencyProfileIcon";
import type {FrequencyProfile} from "@/lib/vocabulary/selection";
import {SessionMix,SessionSizeIcon} from "@/components/training/pilot/SessionSummaryIcons";
import {DirectionIcon} from "@/components/training/pilot/ExerciseSummaryIcons";
import type {TrainingExerciseFamily, TrainingMode} from "@/lib/types";
import Image from "next/image";
import thumbnail from "./collectionThumbnail.module.css";
import {ActionButton} from "./ui/ActionButton";
import {SavedTrainingTools, matchesTraining, type TrainingLanguage, type TrainingListFilter} from "./SavedTrainingTools";
import {DialogSurface} from "./ui/DialogSurface";
import overlays from "./library/libraryOverlays.module.css";
import {AddAction} from "./ui/AddAction";
import {ChevronDown,ChevronUp,Play,Plus,ListOrdered,BookOpen,Layers,Share2} from "lucide-react";
import {IconAction} from "./ui/IconAction";
import { TrainingRecoveryLanguages, type TrainingRecoveryOptions } from "./TrainingRecoveryLanguages";
import { LearningLanguagesHelp } from "./material/LearningLanguagesHelp";
import type {OnboardingLanguage} from "@/lib/onboardingI18n";
import {formatUiMessage,getUiMessages} from "@/lib/uiMessages";
import s from "./trainingOverview.module.css";

/** Presentation data, not a scheduler contract. Unknown counts remain unknown. */
export type TrainingOverviewItem={
 languageCode?:string;frequencyRange?:string;
 editorial?:boolean;materialTitle?:string;family?:TrainingExerciseFamily;
 collection?: {artUrl?:string;level:string;count:number;started?:number;pace?:number};
 id:string;name:string;language:string;description:string;summary:string;sourceKind?:"dictionary"|"collection"|"shared";sourceLabel?:string;accessibleDescription?:string;accessibleSummary?:string;directionLabel?:string;directionModes?:readonly TrainingMode[];frequencyProfile?:FrequencyProfile;frequencyLabel?:string;meaningLabel?:string;meaningLimit?:number|"all";sessionLimitLabel?:string;sessionLimitValue?:number;mixSelectionLabel?:string;mixAccessibleLabel?:string;mixFilter?:"new"|"review"|"both";mixRatio?:number;
 completedToday:number|null;meaningCount:number|null;sessionSize:number|string;cardFilter?:"new"|"review"|"both";
 draftKey?:string;saved?:boolean;canLaunch:boolean;unavailableReason?:string;needsMaterial?:boolean;notice?:string;
};
export type TrainingOverviewAvailability={trainingId:string;status:"loading"|"ready"|"error";dueToday:number|null;totalReviews:number|null;stillNew:number|null;message?:string};
export type TrainingOverviewState=
 |{status:"loading"}
 |{status:"error";message:string}
 |{status:"ready";trainings:TrainingOverviewItem[];mainId:string|null;availability?:TrainingOverviewAvailability;resume?:{sessionId:string;trainingId:string;completed:number;total:number|null;training?:TrainingOverviewItem};emptyTraining?:{trainingId:string;message:string;canReviewAhead?:boolean;draftKey?:string}};
export type TrainingOverviewProps={
 wordProgress?:React.ReactNode;trainingLanguages?:TrainingLanguage[];
 compactRows?:boolean;onBrowseEditorial?:()=>void;
 state:TrainingOverviewState;launchPending?:boolean;interfaceLanguage?:OnboardingLanguage;
 onSelect?:(id:string)=>void;onLaunch:(id:string)=>void;onResume:(sessionId:string)=>void;
 onAvailabilityRetry?:()=>void;onEarlyReview?:(id:string)=>void;onEdit:(id:string,section?:"session")=>void;onCreate:()=>void;onRetry:()=>void;
 onManageLanguages?:()=>void;onOpenLibrary?:()=>void;
 recoveryOptions?:TrainingRecoveryOptions;
};
function SourceKindIcon({kind}:{kind:"dictionary"|"collection"|"shared"}){const Icon=kind==="dictionary"?BookOpen:kind==="shared"?Share2:Layers;return <Icon size={14} aria-hidden="true"/>;}
function OverviewSummary({item,text,accessibleText}:{item:TrainingOverviewItem;text:string;accessibleText?:string}){
 const pieces=text.split(" · ");
 const hasSource=Boolean(item.sourceKind&&pieces[0]===item.language);
 const hasDirection=Boolean(item.directionLabel&&item.directionModes&&pieces.includes(item.directionLabel));
 const hasMix=Boolean(item.mixSelectionLabel&&item.mixAccessibleLabel&&item.mixFilter&&typeof item.mixRatio==="number"&&pieces.includes(item.mixSelectionLabel));
 const hasMeaning=Boolean(item.meaningLabel&&typeof item.meaningLimit==="number"&&pieces.includes(item.meaningLabel));
 const hasSession=Boolean(item.sessionLimitLabel&&typeof item.sessionLimitValue==="number"&&pieces.includes(item.sessionLimitLabel));
 const hasFrequency=Boolean(item.frequencyLabel&&item.frequencyProfile&&pieces.some(piece=>piece.startsWith(`${item.frequencyLabel} `)));
 if(!hasDirection&&!hasFrequency&&!hasMeaning&&!hasSession&&!hasMix&&!hasSource)return <>{text}</>;
 return <span aria-label={accessibleText??text}><span aria-hidden="true">{pieces.map((piece,index)=><React.Fragment key={index}>{index>0&&" · "}{index===0&&hasSource?<>{piece} <span className={s.directionIcon}><SourceKindIcon kind={item.sourceKind!}/></span></>:hasDirection&&piece===item.directionLabel?<span className={s.directionIcon}><DirectionIcon modes={item.directionModes!}/></span>:hasMix&&piece===item.mixSelectionLabel?<SessionMix filter={item.mixFilter!} ratio={item.mixRatio!} label={item.mixAccessibleLabel!}/>:hasMeaning&&piece===item.meaningLabel?<><span className={s.directionIcon}><ListOrdered size={15}/></span>{" "}{item.meaningLimit}</>:hasSession&&piece===item.sessionLimitLabel?<><span className={s.directionIcon}><SessionSizeIcon/></span>{" "}{item.sessionLimitValue}</>:hasFrequency&&piece.startsWith(`${item.frequencyLabel} `)?<><span className={s.directionIcon}><FrequencyProfileIcon profile={item.frequencyProfile!}/></span>{piece.slice(item.frequencyLabel!.length)}</>:piece}</React.Fragment>)}</span></span>;
}
function EditGlyph(){return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16M9 3v6M15 15v6"/></svg>;}
function LoadGlyph(){return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18m-9 9V12m-3 3 3-3 3 3"/></svg>;}
function SelectedGlyph(){return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>;}
function initials(name:string){
 const words=name.match(/[\p{L}\p{N}\p{M}]+/gu)??[];
 return words.slice(0,2).map(word=>Array.from(word)[0]).join("").toLocaleUpperCase("ru");
}

function practiceLabel(item:TrainingOverviewItem, language:OnboardingLanguage){
 const more=getInterfaceCatalog(language).features.trainingCollections.overview;
 const {trainingOverview:copy,trainingHistory:history}=getUiMessages(language);
 const first=item.directionModes?.[0];
 if(item.family==="word-in-context")return copy.contextDirection;
 if(item.family==="sentence")return copy.pausedSentenceLabel;
 if(!first)return item.description;
 const both=item.directionModes?.length===2;
 if(item.family==="idiom")return both?copy.exerciseType.Idioms:
  first==="word-to-definition"?history.exercises.idiomDirect:history.exercises.idiomReverse;
 return both?more.bothDirections:history.modes[first];
}

function personalSource(item:TrainingOverviewItem, language:OnboardingLanguage){
 const more=getInterfaceCatalog(language).features.trainingCollections.overview;
 const title=item.materialTitle?.trim();
 const category=item.sourceKind==="shared"&&item.sourceLabel?item.sourceLabel:more.personal;
 const detail=title && title!==item.name.trim() ? title : title && item.directionModes ? practiceLabel(item,language) : item.language;
 return [category,detail].filter(Boolean).join(" · ");
}

type PausedTraining = {sessionId:string; name:string; progress:string; canContinue:boolean};
function CompactTrainingRow({item,onSelect,onEdit,editLabel,paused,onResume,onLaunch,language}:{
 language: OnboardingLanguage;
 item: TrainingOverviewItem;
 onSelect: TrainingOverviewProps["onSelect"];
 onEdit: TrainingOverviewProps["onEdit"];
 editLabel: string;
 paused?: PausedTraining;
 onResume: TrainingOverviewProps["onResume"];
 onLaunch: TrainingOverviewProps["onLaunch"];
}) {
 const [artFailed,setArtFailed]=useState<string>();
 const [confirmSession,setConfirmSession]=useState<string>();
 const artUrl=item.collection?.artUrl;
 const hideFailedCover=React.useCallback(()=>setArtFailed(artUrl),[artUrl]);
 const editorial=item.editorial??Boolean(item.collection);
 const more=getInterfaceCatalog(language).features.trainingCollections.overview;
 const detail=editorial?formatUiMessage(more.editorial, {level:item.collection?.level??item.language}):personalSource(item,language);
 const copy=getUiMessages(language);
 const detailId=React.useId();
 const close=()=>setConfirmSession(undefined);
 return <div className={`${s.row} ${s.compactRow}`}>
  <span aria-hidden="true" className={s.thumbnail}>
   {editorial&&artUrl&&artFailed!==artUrl
    ? <Image className={thumbnail.monochrome} src={artUrl} width={576} height={500} unoptimized alt="" onError={hideFailedCover}/>
    : initials(item.name)}
  </span>
  <div className={s.rowText}>
   <h3><button type="button" className={s.trainingName} aria-describedby={detailId} aria-haspopup={paused?"dialog":undefined}
    onClick={()=>paused?setConfirmSession(paused.sessionId):onSelect?.(item.id)}>{item.name}</button></h3>
   <div id={detailId}>
    <p>{detail}</p>
    {item.notice&&<p>{item.notice}</p>}
    {!item.canLaunch&&item.unavailableReason&&<p>{item.unavailableReason}</p>}
   </div>
  </div>
  <IconAction className={`${s.icon} ${s.rowAction}`} label={editLabel} onClick={()=>onEdit(item.id)}><EditGlyph/></IconAction>
  {paused && paused.sessionId===confirmSession &&
   <DialogSurface className={overlays.dialog} aria-labelledby={detailId+"-pause"} onDismiss={close}>
    <div className={s.switchTraining}>
     <h2 id={detailId+"-pause"}>{formatUiMessage(more.paused, {name:paused.name})}</h2>
     <p>{formatUiMessage(more.replace, {progress:paused.progress})}</p>
     <ActionButton variant="primary" disabled={!paused.canContinue} onClick={()=>{close();onResume(paused.sessionId);}}>{copy.trainingOverview.continue}</ActionButton>
     <ActionButton disabled={!item.canLaunch} onClick={()=>{close();onLaunch(item.id);}}>{formatUiMessage(copy.trainingOverview.startNamed,{name:item.name})}</ActionButton>
     {!item.canLaunch&&item.unavailableReason&&<p>{item.unavailableReason}</p>}
     <ActionButton onClick={close}>{copy.builder.cancel}</ActionButton>
    </div>
   </DialogSurface>}
 </div>;
}
export function TrainingOverview({state:incomingState,wordProgress,trainingLanguages=[],compactRows=false,onBrowseEditorial,launchPending=false,interfaceLanguage="en",onSelect,onLaunch,onResume,onEdit,onCreate,onRetry,onEarlyReview,onAvailabilityRetry,onManageLanguages,onOpenLibrary,recoveryOptions}:TrainingOverviewProps){
 const extra=getInterfaceCatalog(interfaceLanguage).features.trainingCollections.overview;
 const reasonId=React.useId();
 const [filter,setFilter]=useState<TrainingListFilter>({query:"",language:""});
 // Accepted session data must not replace the launch hero during preparation.
 const settledState=useRef(incomingState);
 React.useLayoutEffect(()=>{if(!launchPending)settledState.current=incomingState;},[incomingState,launchPending]);
 const state=launchPending?settledState.current:incomingState;
 const copy=getUiMessages(interfaceLanguage).trainingOverview;
 const navigation=getUiMessages(interfaceLanguage).navigation;
 const settings=getUiMessages(interfaceLanguage).settings;
 const home=useRef<HTMLDivElement>(null);
 const list=useRef<HTMLDivElement>(null);
 const [more,setMore]=useState(false);
 const [above,setAbove]=useState(false);
 const trainingCount=state.status==="ready"?state.trainings.length:0;
 const updateMore=()=>{const el=list.current;setMore(Boolean(el&&el.scrollTop+el.clientHeight<el.scrollHeight-3));setAbove(Boolean(el&&el.scrollTop>3));};
 useEffect(()=>{
  const el=list.current;if(!el)return;
  const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(updateMore):null;
  observer?.observe(el);updateMore();return()=>observer?.disconnect();
 },[state.status,trainingCount]);
 if(state.status==="loading")return <div className={s.home} lang={interfaceLanguage} aria-busy="true"><h1 className={s.srOnly}>{navigation.training}</h1><DelayedReadNotice><p role="status">{copy.loading}</p></DelayedReadNotice></div>;
 if(state.status==="error")return <div className={s.home} lang={interfaceLanguage} aria-busy={launchPending}><h1>{navigation.training}</h1><p role="alert">{state.message}</p><button className={s.start} onClick={onRetry}>{copy.retry}</button></div>;
 const resumable=state.resume&&canContinueTrainingSession({completedActions:state.resume.completed,plannedTotal:state.resume.total})?state.resume:undefined;
 const main=resumable?.training??state.trainings.find(item=>item.id===(resumable?.trainingId||state.mainId));
 const resume=main&&resumable?.trainingId===main.id?resumable:undefined;
 const recoverMaterial=!resume&&main?.needsMaterial&&onManageLanguages&&onOpenLibrary;
 const empty=main&&state.emptyTraining?.trainingId===main.id&&(!state.emptyTraining.draftKey||state.emptyTraining.draftKey===main.draftKey)?state.emptyTraining:undefined;
 const availability=main&&state.availability?.trainingId===main.id?state.availability:undefined;
 const total=resume?.total??null;
 const completed=resume?Math.min(Math.max(resume.completed,0),total===null?Infinity:Math.max(total,0)):0;
 const pending=!resume&&availability?.status==="loading";
 const metrics=resume?[[copy.done,completed],[copy.remaining,total===null?null:Math.max(0,total-completed)]] as const:[[copy.dueToday,availability?.status==="ready"?availability.dueToday:null],[copy.totalReviews,availability?.status==="ready"?availability.totalReviews:null],[copy.stillNew,availability?.status==="ready"?availability.stillNew:null]] as const;
 const known=!resume&&availability?.status==="ready";
 const noReadyCards=known&&(Boolean(empty)||(main?.cardFilter==="new"?availability.stillNew===0:main?.cardFilter==="both"?availability.dueToday===0&&availability.stillNew===0:availability.dueToday===0));
 const readyEarly=noReadyCards&&(empty?empty.canReviewAhead:main?.cardFilter!=="new")&&(availability.totalReviews??0)>0&&onEarlyReview;
 const readyEdit=(noReadyCards||Boolean(empty&&!known))&&!readyEarly&&!(empty&&!known&&empty.canReviewAhead&&onEarlyReview);
 const guidance=known?trainingEmptyState(interfaceLanguage,main?.cardFilter,availability):null;
 const emptyMessage=!resume?((!empty||empty.canReviewAhead?guidance?.message:undefined)??empty?.message):undefined;
 const includeNew=Boolean(noReadyCards&&guidance?.includeNew&&(!empty||empty.canReviewAhead));
 const collection=main?.collection;
 const compact=Boolean(collection||compactRows||onBrowseEditorial);
 const personal=compact && main && (main.editorial??Boolean(collection))===false ? main : undefined;
 const offerMaterial=personal && !collection && personal.cardFilter==="both" && readyEdit && known
    && availability.dueToday===0 && availability.totalReviews===0 && availability.stillNew===0;
 const paused=resume && main ? {sessionId:resume.sessionId,name:main.name,progress:collectionProgress(interfaceLanguage,completed,total),canContinue:main.canLaunch&&!launchPending}:undefined;
 const alternatives=state.trainings.filter(item=>item.saved!==false && !(compact && item.id===main?.id));
 const canFilter=compact && alternatives.length>0;
 const selection={
   query:canFilter ? filter.query : "",
   language:canFilter && trainingLanguages.length>1 && trainingLanguages.some(item=>item.id===filter.language) ? filter.language : "",
 };
 const saved=canFilter ? alternatives.filter(item=>matchesTraining(item,selection)) : alternatives;
 const currentMatch=main && main.saved!==false && selection.query.trim() && matchesTraining(main,selection);
 const actions=compact&&<SavedTrainingTools language={interfaceLanguage} filter={selection} onChange={setFilter} canFilter={canFilter}
    languages={trainingLanguages} create={copy.create} onCreate={onCreate} onBrowse={onBrowseEditorial} />;
 const activity=collection&&main&&!recoverMaterial
   ? resume ? collectionProgress(interfaceLanguage,completed,total)
   : known&&!emptyMessage ? collectionActivity(interfaceLanguage,main.cardFilter==="new"?0:availability.dueToday,
       main.cardFilter==="review"?0:availability.stillNew,main.sessionSize,collection.pace)
   : null : null;
 const noCards=localizedField("trainingOverviewState", "noMatchingCards")[interfaceLanguage];
 // The disabled button already states the outcome. Keep the guidance specific to this selection.
 const noMatches=emptyMessage===copy.noMatchingCards || emptyMessage===localizedField("trainingScreen","noMatchingCards")[interfaceLanguage];
 const inlineHint=compact && !offerMaterial && !recoverMaterial && !includeNew && !readyEarly && noMatches &&
    (readyEdit || (empty && !known && !(empty.canReviewAhead && onEarlyReview)))
     ? main?.frequencyRange ? formatUiMessage(extra.adjustFrequency,{range:main.frequencyRange})
       : extra.adjustSelection
     : undefined;
 const emptyAction=offerMaterial ? <>
   <button type="button" className={s.start} disabled={launchPending} onClick={()=>onEdit(personal.id)}>{copy.editTraining}</button>
   {onOpenLibrary&&<button type="button" className={s.retry} onClick={onOpenLibrary}>{navigation.library}</button>}
  </> : <button type="button" className={s.start} data-empty="true" disabled aria-describedby={emptyMessage?reasonId:undefined}>{noCards}</button>;
 return <div ref={home} data-compact={compact || undefined} className={s.home} lang={interfaceLanguage} aria-busy={launchPending}>
  <h1 className={s.srOnly}>{navigation.training}</h1>
  {main?<section className={s.hero} data-recipe="selected" data-resuming={resume ? "true" : undefined} aria-label={resume?copy.currentTraining:copy.mainTraining}>
   {collection?<CollectionCover language={interfaceLanguage} languageName={main.language} materialLanguage={main.languageCode} name={main.name} {...collection} personal={personal?personalSource(personal,interfaceLanguage):undefined}>
    <IconAction className={s.icon} label={formatUiMessage(copy.edit,{name:main.name})} onClick={()=>onEdit(main.id)}><EditGlyph/></IconAction>
   </CollectionCover>:<>
   <div className={s.heroTop}><span className={s.eyebrow}>{main.language}{!compact&&main.sourceKind&&<span className={s.sourceIcon} role="img" aria-label={main.sourceLabel} title={main.sourceLabel}><SourceKindIcon kind={main.sourceKind}/></span>}{resume?` · ${copy.inProgress}`:""}</span><IconAction className={s.icon} label={formatUiMessage(copy.edit,{name:main.name})} onClick={()=>onEdit(main.id)}><EditGlyph/></IconAction></div>
   <div className={s.heroIntro}><h2 title={main.name}>{main.name}</h2>
    {personal?<p className={s.personalDetails} title={main.accessibleDescription}>
     {main.materialTitle&&main.materialTitle!==main.name&&<span>{main.sourceLabel&&main.materialTitle!==copy.allDictionaries&&main.sourceLabel+" · "}{main.materialTitle}</span>}
     {[main.materialTitle===main.name&&main.sourceLabel,practiceLabel(main,interfaceLanguage),main.cardFilter!=="both"&&main.mixSelectionLabel,
      typeof main.sessionSize==="number"?formatUiMessage(copy.sessionLimitAccessible,{count:main.sessionSize}):main.sessionSize].filter(Boolean).join(" · ")}
    </p>:<p className={s.description} title={main.accessibleDescription??main.description}><OverviewSummary item={main} text={main.description} accessibleText={main.accessibleDescription}/></p>}
   </div>
   {!recoverMaterial&&<dl className={s.numbers} aria-busy={pending} style={{"--metrics-count":metrics.length} as React.CSSProperties}>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{pending?<span className={s.pulse} aria-label={copy.loading}/>:<span key={`${main.id}:${value}`} className={s.count}>{value??"—"}</span>}</dd></div>)}</dl>}
   </>}
   {activity&&<p className={s.emptyMessage} role="status">{activity}</p>}
   {compact&&!inlineHint&&emptyMessage&&<p id={reasonId} className={s.emptyMessage} role="status">{emptyMessage}</p>}
   {resume&&total!==null&&total>0&&<div className={s.progress} role="progressbar" aria-label={copy.sessionProgress} aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed}><span style={{width:`${completed/total*100}%`}}/></div>}
   {!resume&&availability?.status==="error"&&<p className={s.emptyMessage} role="status">{availability.message??copy.availabilityFailed}{onAvailabilityRetry&&<button className={s.retry} onClick={onAvailabilityRetry}>{copy.retry}</button>}</p>}
   {recoverMaterial ? <div className={s.materialRecovery} data-onboarding="launch-unavailable">
    <p className={s.description} role="status">{main.unavailableReason}</p>
    <div className={s.heroActions}>
     <button type="button" className={s.start} onClick={onManageLanguages}>{settings.learningLanguages}</button>
     <button type="button" className={s.retry} onClick={onOpenLibrary}>{navigation.library}</button>
    </div>
    <TrainingRecoveryLanguages language={interfaceLanguage} options={recoveryOptions}/>
    <LearningLanguagesHelp language={interfaceLanguage} />
   </div> : <div className={s.heroActions} title={inlineHint?undefined:emptyMessage}>{includeNew?<button type="button" className={s.start} disabled={launchPending} onClick={()=>onEdit(main.id,"session")}>{copy.adjustMix}</button>:readyEarly?<button type="button" className={s.start} disabled={launchPending||!main.canLaunch} onClick={()=>onEarlyReview?.(main.id)}><Play size={16} fill="currentColor"/>{copy.earlyReview}</button>:readyEdit?emptyAction:empty&&!known?onEarlyReview&&empty.canReviewAhead?<button type="button" className={s.start} disabled={launchPending||!main.canLaunch} onClick={()=>onEarlyReview(main.id)}><Play size={16} fill="currentColor"/>{copy.earlyReview}</button>:emptyAction:<button type="button" className={s.start} disabled={launchPending||!main.canLaunch} data-onboarding="launch" onClick={()=>resume?onResume(resume.sessionId):onLaunch(main.id)}><Play size={16} fill="currentColor"/>{resume?copy.continue:collection?.started?extra.continue:copy.start}</button>}
    {inlineHint&&<p id={reasonId} className={s.actionHint} role="status">{inlineHint}</p>}
    {!compact&&emptyMessage&&<p id={reasonId} className={s.srOnly} role="status">{emptyMessage}</p>}
    {includeNew&&readyEarly&&<button type="button" className={s.retry} disabled={launchPending||!main.canLaunch} onClick={()=>onEarlyReview?.(main.id)}><Play size={16} fill="currentColor"/>{copy.earlyReview}</button>}
   </div>}
   {main.notice&&<p className={s.description} role="status">{main.notice}</p>}
   {!recoverMaterial&&!main.canLaunch&&main.unavailableReason&&<p className={s.description} role="status">{main.unavailableReason}</p>}
  </section>:!state.trainings.length?<section className={s.hero}><h2>{copy.firstTraining}</h2>{!compact&&<button type="button" className={s.start} data-onboarding="create-training" onClick={onCreate}><Plus size={16}/>{copy.create}</button>}</section>:null}
  {!main?.needsMaterial&&wordProgress}
  {actions}
  {(!compact||canFilter)&&
  <section className={s.saved} aria-label={compact?extra.others:copy.saved}>
   {!compact&&<div className={s.savedHeading}><h2>{copy.saved}</h2><span data-onboarding="create-training"><AddAction onClick={onCreate}>{copy.create}</AddAction></span></div>}
   {saved.length?<div className={s.listViewport}><div ref={list} className={s.list} onScroll={updateMore} tabIndex={compact ? undefined : 0}>{saved.map(item=>compact
    ? <CompactTrainingRow language={interfaceLanguage} key={item.id} item={item} paused={paused} onResume={onResume} onLaunch={onLaunch} onSelect={id=>{
       if (home.current) home.current.scrollTop = 0;
       onSelect?.(id);
     }} onEdit={onEdit} editLabel={formatUiMessage(copy.edit,{name:item.name})}/>
    : <div className={`${s.row} ${item.id===state.mainId?s.selected:""}`} key={item.id}>
    <div className={s.rowText}><h3><button type="button" className={s.trainingName} aria-pressed={item.id===state.mainId} onClick={()=>onSelect?.(item.id)}>{item.name}</button></h3><p title={item.accessibleSummary??item.summary}><OverviewSummary item={item} text={item.summary} accessibleText={item.accessibleSummary}/></p>{item.notice&&<p>{item.notice}</p>}{!item.canLaunch&&item.unavailableReason&&<p>{item.unavailableReason}</p>}</div>
    <IconAction className={`${s.icon} ${s.rowAction}`} label={formatUiMessage(copy.loadNamed,{name:item.name})} aria-pressed={item.id===state.mainId} onClick={()=>onSelect?.(item.id)}>{item.id===state.mainId?<SelectedGlyph/>:<LoadGlyph/>}</IconAction>
    <IconAction className={`${s.icon} ${s.rowAction}`} label={formatUiMessage(copy.edit,{name:item.name})} onClick={()=>onEdit(item.id)}><EditGlyph/></IconAction>
   </div>)}</div>{above&&<div className={`${s.fade} ${s.fadeTop}`}><button type="button" aria-label={copy.previousSaved} onClick={()=>list.current?.scrollBy({top:-Math.max(100,list.current.clientHeight*.7),behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})}><ChevronUp size={16}/></button></div>}{more&&<div className={s.fade}><button type="button" aria-label={copy.moreSaved} onClick={()=>list.current?.scrollBy({top:Math.max(100,list.current.clientHeight*.7),behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})}><ChevronDown size={16}/></button></div>}</div>:<p className={s.emptySaved} role="status">{compact ? currentMatch ? extra.currentMatch : extra.noResults : copy.noSaved}</p>}
  </section>}
 </div>;
}
