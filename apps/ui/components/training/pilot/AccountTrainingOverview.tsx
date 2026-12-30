"use client";
import { cardTranslationLanguages } from "@/lib/translation/cardTranslationLanguages";
import { AppInstall } from "@/components/system/AppInstall";
import { useOnboardingActive } from "@/components/onboarding/Onboarding";
import { SelectedCollection } from "@/components/guest/CollectionContinuation";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import {canContinueTrainingSession} from "@/lib/training/sessionLifecycle";
import {previewArtUrl} from "@/lib/preview";
import type {LibraryLabelScope} from "@/components/navigation/LibraryDestination";
import {parseLibraryEntryFilters} from "@/lib/platform/librarySearchScope";
import {partId} from "@/lib/vocabulary/partsOfSpeech";
import {coverRequest, useTrainingCover} from "./useTrainingCover";
import {useCollectionStats} from "./useCollectionStats";
import {useCollectionPreviews} from "@/lib/collectionPreview";
import { isStarterPendingForLanguage } from "@/lib/training/setups/model";
import React, {useEffect,useState} from "react";
import {localizedField} from "@/lib/i18n/catalog";
import {TrainingOverview, type TrainingOverviewItem,type TrainingOverviewAvailability} from "@/components/practice/TrainingOverview";
import type { TrainingRecoveryOptions } from "@/components/practice/TrainingRecoveryLanguages";
import {ProductionArticleReading} from "@/components/practice/article/ProductionArticleReading";
import type {OnboardingLanguage} from "@/lib/onboardingI18n";
import {getUiMessages} from "@/lib/uiMessages";
import type {TrainingSetupDraft} from "@/lib/training/setups/types";
import type {SavedTraining, TrainingSetupsSnapshot} from "@/lib/training/setups/model";
import {isTrainingSetupDraftSupported, isTrainingSetupMaterialAvailable, type TrainingSetupOption} from "@/lib/training/setups/availability";
import {canonicalDraft} from "@/lib/training/setups/model";
import {trainingMetadata} from "@/lib/training/setups/metadata";
import {readLastSelectedTraining,writeLastSelectedTraining,resolveHighlightedTraining} from "@/lib/training/setups/lastSelected";
import s from "./accountTrainingOverview.module.css";

export type OwnedTrainingOverviewSession={languageCode?:string;trainingId?:string;id:string; completed:number; total:number|null;draft?:TrainingSetupDraft;reviewTiming?:"early"};
type Props={
 wordProgress?:React.ReactNode;
 dailyLimitReached?:boolean;
 pauseOverviewReads?:boolean;
 onBrowseEditorial?:(listId?:string)=>void;
 onBrowseCollection?:(collection:{id:string; name:string; ownership:"owned"|"received"} | {editorialId:string}, language:string)=>void;
 onBrowseLabel?:(scope:LibraryLabelScope, language:string)=>void;
 preferSelected?:boolean; selectedTrainingId?:string|null; availability?:TrainingOverviewAvailability;  ownerId?:string; interfaceLanguage:OnboardingLanguage; languageCode:string;
 emptyTraining?:{trainingId:string;message:string;canReviewAhead?:boolean;draftKey?:string}; onEarlyReview?:(training:SavedTraining)=>void;
 languageOptions:TrainingSetupOption[]; lists:TrainingSetupOption[]; dictionaries:TrainingSetupOption[]; scenarios:TrainingSetupOption[];
 snapshot:TrainingSetupsSnapshot; accountStatus:"idle"|"loading"|"ready"|"error";
 onSelectCurrentSession?:()=>void;
 initialDraft:TrainingSetupDraft; ownedSession?:OwnedTrainingOverviewSession; activeSessionLabel?:string;
 launchPending?:boolean; pending:boolean; ready:boolean; continueDisabled:boolean;
 sourcesSettled?:boolean; onManageLanguages?:()=>void; onOpenLibrary?:()=>void;
 recoveryOptions?:TrainingRecoveryOptions;
 materialUnavailable:string; partialMaterialNotice:string; setupUnavailable:string; translationUnavailable:string; translationLanguage:string|null|undefined; secondaryTranslationLanguage?:string|null;
 onSelect:(training:SavedTraining,action:"edit"|"edit-session"|"load"|"launch")=>void;
 onCreate:()=>void; onEditCurrentSession?:()=>void; onDefaultLaunch:()=>void; onContinue:()=>void; onRetry:()=>void;
 children?:React.ReactNode;
};

/** Displays accepted account configuration. Availability still belongs to the current
 * language's catalog and is checked again by the existing start controller. */
export function AccountTrainingOverview(p:Props){
 const entry=React.useContext(SelectedCollection);
 const onboarding = useOnboardingActive();
 const previews=useCollectionPreviews();
 const copy=getUiMessages(p.interfaceLanguage).trainingOverview;
 const accountCopy=getUiMessages(p.interfaceLanguage).accountTrainingSetups;
 const trainings=p.snapshot.document.trainings;
 const language=(code:string)=>new Intl.DisplayNames([p.interfaceLanguage],{type:"language"}).of(code)??p.languageOptions.find(item=>item.value===code)?.label??code.toUpperCase();
 const [selected,setSelected]=useState<{ownerId:string|undefined;id:string|null}>(()=>({ownerId:p.ownerId,id:readLastSelectedTraining(p.ownerId)}));
 useEffect(()=>{setSelected({ownerId:p.ownerId,id:readLastSelectedTraining(p.ownerId)});},[p.ownerId]);
 const selectedId=p.selectedTrainingId!==undefined ? p.selectedTrainingId
   : resolveHighlightedTraining(trainings,selected.ownerId===p.ownerId?selected.id:null,p.snapshot.document.mainTrainingId);
 const previewFor = (draft:TrainingSetupDraft, code:string) =>
   (draft.materialMode ?? "collection") === "collection" && !draft.librarySelection?.labelId
     ? previews.find(entry => entry.language === code && draft.listValue === "curated:" + entry.listId)
     : undefined;
 const material=(draft:TrainingSetupDraft)=>{
  if(draft.librarySelection?.labelName) return draft.librarySelection.labelName;
  if(draft.materialMode==="all-dictionaries") return copy.allDictionaries;
  if(draft.materialMode==="selected-dictionaries") return (draft.dictionaryIds??[])
   .map(id=>p.dictionaries.find(item=>item.value===id)?.label).filter(Boolean).join(", ");
  return p.lists.find(item=>item.value===draft.listValue)?.label;
 };
 const defaultTraining:SavedTraining={id:"current-setup",name:material(p.initialDraft)||copy.mainTraining,languageCode:p.languageCode,draft:p.initialDraft};
 const savedSessionTraining=trainings.find(training=>training.id===p.ownedSession?.trainingId);
 const sessionDraft=p.ownedSession?.draft??savedSessionTraining?.draft??p.initialDraft;
 const sessionTraining:SavedTraining={...defaultTraining,id:"owned-session",languageCode:p.ownedSession?.languageCode??savedSessionTraining?.languageCode??p.languageCode,name:p.activeSessionLabel||savedSessionTraining?.name||material(sessionDraft)||copy.currentTraining,draft:sessionDraft};
 const activeTraining = !p.preferSelected && p.ownedSession && canContinueTrainingSession({
   completedActions:p.ownedSession.completed, plannedTotal:p.ownedSession.total,
 }) ? sessionTraining : trainings.find(t => t.id === selectedId) ?? defaultTraining;
 const active = previewFor(activeTraining.draft, activeTraining.languageCode);
 const activeList = p.lists.find(option => option.value === activeTraining.draft.listValue);
 const source = activeTraining.draft;
 const collectionSource = (source.materialMode ?? "collection") === "collection" && !source.librarySelection?.labelId &&
   (activeList && !activeList.disabled || active) && /^(user|curated):[^:]+$/.test(source.listValue)
   ? {id:source.listValue.split(":")[1], kind:source.listValue.startsWith("curated:") ? "editorial" as const
     : activeList?.ownership === "received" ? "received" as const : "user" as const}
   : undefined;
 const readsPaused = p.pauseOverviewReads || p.launchPending || p.accountStatus !== "ready" ||
   (p.sourcesSettled && activeTraining.languageCode === p.languageCode &&
     !isTrainingSetupMaterialAvailable(activeTraining.draft, p.lists, p.dictionaries));
 // Wait for the source before choosing between collection and material coverage.
 const stats = useCollectionStats(readsPaused || p.sourcesSettled === false ? undefined : p.ownerId,
   activeTraining.languageCode, activeTraining.draft, collectionSource);
 const coverBody = !active && !readsPaused && p.sourcesSettled && activeTraining.languageCode === p.languageCode
   && p.languageOptions.some(option => option.value === p.languageCode && !option.disabled)
   ? coverRequest(activeTraining.draft, p.languageCode, p.dictionaries.filter(d => !d.disabled).map(d => d.value))
   : undefined;
 const scene = useTrainingCover(p.ownerId, coverBody);
 const personalCover = p.sourcesSettled === false && !readsPaused ? {pending:true} : scene;
 const item=(training:SavedTraining):TrainingOverviewItem=>{
  const local=training.languageCode===p.languageCode;
  const languageAvailable=p.languageOptions.some(option=>option.value===training.languageCode);
  const materialAvailable=!local||isTrainingSetupMaterialAvailable(training.draft,p.lists,p.dictionaries);
  const partial=local&&materialAvailable&&training.draft.materialMode==="selected-dictionaries"&&training.draft.dictionaryIds?.some(id=>!p.dictionaries.some(source=>source.value===id));
  const supported=!local||isTrainingSetupDraftSupported(training.draft,p.scenarios);
  const sentencePaused=training.draft.family==="sentence"||training.draft.scenarioId==="sentences";
  const translationAvailable = training.draft.family !== "word-in-context" || p.translationLanguage === undefined ||
    cardTranslationLanguages(training.languageCode, p.translationLanguage, p.secondaryTranslationLanguage).primary !== null;
  const size=training.draft.sessionSize??defaultSessionLength;
  const sourceKind=training.draft.materialMode==='all-dictionaries'||training.draft.materialMode==='selected-dictionaries'?'dictionary':p.lists.find(option=>option.value===training.draft.listValue)?.ownership==='received'?'shared':'collection';
  const sourceLabel=training.draft.librarySelection?.labelName
   ? getUiMessages(p.interfaceLanguage).builder.source
   : sourceKind==="dictionary"&&(training.draft.dictionaryIds?.length??0)>1
    ? getUiMessages(p.interfaceLanguage).builderScope.dictionaries
    : localizedField('sourcePicker',sourceKind==='shared'?'sharedSingular':sourceKind==='dictionary'?'dictionarySingular':'collectionSingular')[p.interfaceLanguage];
  const metadata=trainingMetadata(training.draft,p.interfaceLanguage,language(training.languageCode));
  const preview = p.sourcesSettled && (!languageAvailable || !materialAvailable) ? undefined : previewFor(training.draft, training.languageCode);
  const collection = preview
    ? {listId:preview.listId, slug:preview.slug, level:preview.level, count:preview.count, artUrl:p.pauseOverviewReads ? undefined : previewArtUrl(preview)}
    : undefined;
  // Editorial identity belongs to the source, independently of saved or resumed settings.
  const editorial = Boolean(preview);
  const materialTitle = preview?.title ?? (local && materialAvailable ? material(training.draft) : undefined);
  const {draft}=training;
  const vocabulary=draft.vocabulary;
  const label=draft.librarySelection;
  const labelId=label?.labelId;
  const labelFilters=labelId && label && !label.articles &&
    (!label.languageCode || label.languageCode===training.languageCode) &&
    draft.materialMode==="all-dictionaries" && draft.sourceValue==="all" && draft.dateWindow==="all"
    ? parseLibraryEntryFilters({
      parts:(draft.partOfSpeech ?? []).map(partId),
      article:draft.nounArticles?.length===1 ? draft.nounArticles[0] : null,
      vocabulary,
    }) : undefined;
  const browseCollection = training !== activeTraining || !collectionSource ? undefined
    : collectionSource.kind === "editorial" ? {editorialId:collectionSource.id}
    : activeList ? {id:collectionSource.id, name:activeList.label, ownership:activeList.ownership ?? "owned" as const} : undefined;
  const onBrowseSource = !languageAvailable || !materialAvailable ? undefined
    : p.onBrowseLabel && labelFilters && label && labelId
      ? () => p.onBrowseLabel?.({labelId,labelName:label.labelName,query:label.query,category:label.category,filters:labelFilters},training.languageCode)
      : browseCollection && p.onBrowseCollection ? () => p.onBrowseCollection?.(browseCollection, training.languageCode)
      : undefined;
  const frequencyRange=vocabulary?.mode==="frequency"
    ? [vocabulary.from,vocabulary.to].map(value=>value.toLocaleString(p.interfaceLanguage)).join("–") : undefined;
  return {onBrowseSource,dailyLimitReached:p.dailyLimitReached,...(training === activeTraining ? {...stats, personalCover} : {}),collection,editorial,materialTitle,frequencyRange,languageCode:training.languageCode,family:training.draft.family,sourceKind,sourceLabel,draftKey:JSON.stringify([training.languageCode,canonicalDraft(training.draft)]),id:training.id,name:training.name,language:language(training.languageCode),...metadata,accessibleSummary:[language(training.languageCode),sourceLabel,metadata.accessibleDescription].join(' · '),
   cardFilter:training.draft.cardFilter,completedToday:null,meaningCount:null,notice:partial?p.partialMaterialNotice:undefined,sessionSize:size==="all-due-today"?copy.allDue:size,
   canLaunch:!sentencePaused&&p.ready&&!p.pending&&languageAvailable&&materialAvailable&&supported&&translationAvailable,
   needsMaterial:p.sourcesSettled&&(!languageAvailable||!materialAvailable),
   unavailableReason:sentencePaused?copy.sentencePaused:!languageAvailable?p.materialUnavailable:!materialAvailable?p.materialUnavailable:!supported?p.setupUnavailable:!translationAvailable?p.translationUnavailable:undefined};
 };
 const topic=entry?.topic;
 const items=trainings.filter(training => !entry?.blocked || !topic ||
   training.name !== topic.title || training.languageCode !== topic.language || training.draft.listValue !== "curated:" + topic.listId ||
   (training.draft.materialMode ?? "collection") !== "collection" || Boolean(training.draft.librarySelection)).map(item);
 // Session identity is independent of a preset: matching by name or equal drafts would
 // wrongly attribute a resumed run after edits or deletion on another device.
 if(p.ownedSession&&!savedSessionTraining)items.unshift({...item(sessionTraining),saved:false,sessionSize:p.ownedSession.reviewTiming==="early"&&sessionTraining.draft.sessionSize==="all-due-today"?copy.allCards:item(sessionTraining).sessionSize,canLaunch:!p.continueDisabled});
 else if(!selectedId)items.push({...item(defaultTraining),saved:false,
  ...(isStarterPendingForLanguage(p.snapshot, p.languageCode)?{canLaunch:false,unavailableReason:accountCopy.preparingStarter}:{})});
 const featuredId=topic && "featured:"+topic.listId;
 if(topic && featuredId)items.unshift({
   ...(active?.listId === topic.listId && !activeTraining.draft.librarySelection && stats.coverage?.status === "ready"
     ? {coverage:stats.coverage} : {}),
   dailyLimitReached:entry?.blocked,id:featuredId,readOnly:true,onDismiss:entry?.blocked?entry.dismiss:undefined,name:topic.title,materialTitle:topic.title,languageCode:topic.language,language:language(topic.language),
   description:"",summary:"",completedToday:null,meaningCount:topic.count??null,sessionSize:defaultSessionLength,
   collection:{listId:topic.listId,slug:topic.slug,level:topic.level??"",count:topic.count??0,artUrl:topic.art},
   canLaunch:!entry?.blocked&&!p.launchPending,sourceKind:"collection",cardFilter:"new",saved:false,
 });
 const select=(id:string,action:"edit"|"edit-session"|"load"|"launch")=>{
  if(entry && id===featuredId){if(action==="launch"&&!entry.blocked)entry.start();return;}
  entry?.dismiss();
  const saved=trainings.find(training=>training.id===id);
  if(action==="load" && p.ownedSession && !savedSessionTraining && id===sessionTraining.id){
   p.onSelectCurrentSession?.();
   return;
  }
  if(saved){if(p.selectedTrainingId===undefined && (action==="load"||action==="launch")){setSelected({ownerId:p.ownerId,id});writeLastSelectedTraining(p.ownerId,id);}p.onSelect(saved,action);}
  else if(action==="edit-session"&&p.onEditCurrentSession)p.onEditCurrentSession();else if(action==="edit"||action==="edit-session")p.onCreate();else if(!isStarterPendingForLanguage(p.snapshot, p.languageCode))p.onDefaultLaunch();
 };
 return <div className={s.viewport}><div className={s.reading}><ProductionArticleReading>
  <TrainingOverview key={p.ownerId}
   footer={!onboarding && !entry && !p.ownedSession && !p.launchPending && !p.dailyLimitReached &&
     <AppInstall language={p.interfaceLanguage} home />}
   trainingLanguages={p.languageOptions.filter(option=>!option.disabled).map(option=>({id:option.value,label:language(option.value)}))}
   compactRows={Boolean(entry||previews.length)} onBrowseEditorial={p.onBrowseEditorial} wordProgress={p.wordProgress}
   launchPending={p.launchPending} interfaceLanguage={p.interfaceLanguage}
   onManageLanguages={p.onManageLanguages} onOpenLibrary={p.onOpenLibrary} recoveryOptions={p.recoveryOptions}
   state={p.accountStatus==="error"?{status:"error",message:accountCopy.loadFailed}:p.accountStatus!=="ready"?{status:"loading"}:{status:"ready",trainings:items,availability:p.availability,mainId:featuredId??selectedId??defaultTraining.id,emptyTraining:p.emptyTraining,
    preferSelected:!!entry||p.preferSelected, resume:!entry&&p.ownedSession?{pace:p.preferSelected?undefined:stats.pace,sessionId:p.ownedSession.id,trainingId:savedSessionTraining?.id??sessionTraining.id,completed:p.ownedSession.completed,total:p.ownedSession.total,training:{...item(sessionTraining),id:savedSessionTraining?.id??sessionTraining.id,canLaunch:!p.continueDisabled}}:undefined}}
   onSelect={id=>select(id,"load")} onEarlyReview={p.onEarlyReview?id=>{const selectedTraining=trainings.find(training=>training.id===id)??(id===defaultTraining.id?defaultTraining:undefined);if(selectedTraining)p.onEarlyReview?.(selectedTraining);}:undefined} onLaunch={id=>select(id,"launch")} onEdit={(id,section)=>select(id,section==="session"?"edit-session":"edit")} onCreate={p.onCreate} onRetry={p.onRetry} onResume={p.onContinue}/>
 </ProductionArticleReading></div>
  <div className={s.notices}>{p.children}</div>
 </div>;
}
