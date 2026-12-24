'use client';
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder, PendingLabel } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import {ActionButton} from '@/components/practice/ui/ActionButton';
import { localizedSection, localizedField } from "@/lib/i18n/catalog";

import {localRecordSnapshotStore} from '@/lib/collections/sharing/corruptLocalRecord';
import {readAcceptJournal} from '@/lib/collections/sharing/acceptJournal';
import {previewCollectionShare} from '@/lib/collections/sharing/shareCommandClient';

import {CorruptLocalRecovery} from './CorruptLocalRecovery';
import React,{useEffect} from 'react';
import {Eye,FileText} from 'lucide-react';
import type {OnboardingLanguage} from '@/lib/onboardingI18n';
import {organizationCopy} from '../organization/copy';
import s from '../organization/organization.module.css';
import {useShareInvitation} from './useShareInvitation';
const copy=localizedSection("invitationPreview");
type InvitationProps={userId:string;code:string;locale:OnboardingLanguage;onClose:()=>void;onConfirmed?:()=>void;onOpen:(id:string,name?:string,entryCount?:number)=>void};
export function InvitationPreview(props:InvitationProps){
 const controller=useShareInvitation(props.userId,props.code);
 return <InvitationPreviewView {...props} controller={controller}/>;
}
export function InvitationPreviewView({userId,code,locale,onClose,onOpen,onConfirmed,controller}:InvitationProps&{controller:ReturnType<typeof useShareInvitation>}){
 const {state,accept,reconcile,retry,refresh}=controller;
 useBackLayer(true, () => {
   if (state.status !== "saving" && state.status !== "uncertain") onClose();
 });
 useEffect(()=>{if(state.status==='accepted')onConfirmed?.();},[state.status,onConfirmed]);
 const t=copy[locale],common=organizationCopy(locale);
 return <section data-onboarding="invitation-preview" className={`${s.catalog} ${s.invitation}`} aria-busy={state.status==='loading'||state.status==='saving'}><CorruptLocalRecovery scopeKey={JSON.stringify([userId,code])} storageKey={'2000nl.pending-share-accept.v1.'+encodeURIComponent(userId)} valid={raw=>['saving','uncertain'].includes(state.status)||Boolean(readAcceptJournal(localRecordSnapshotStore(raw),userId))} verify={async signal=>{try{await previewCollectionShare(userId,code,signal);}catch(error){if(!(error instanceof Error)||error.message!=='share_preview_not_found')throw error;};}} trigger={state.status} locale={locale} onClose={onClose} onReset={()=>{void refresh();}}/>
  {state.status==='loading'?<DelayedReadNotice><ReadPlaceholder label={common.loading}/></DelayedReadNotice>:state.status==='unavailable'||state.status==='error'?<><p role="alert">{state.status==='error'?(localizedField("invitationPreview", "loadError")[locale]):t.unavailable}</p><div><ActionButton onClick={()=>void refresh()}>{common.retry}</ActionButton><ActionButton onClick={onClose}>{common.close}</ActionButton></div></>:state.status==='accepted'?<><h2>{state.available?t.accepted:t.revoked}</h2><div>{state.available&&<ActionButton variant="primary" data-onboarding="invitation-open" onClick={()=>onOpen(state.collectionId,state.name,state.entryCount)}>{common.open}</ActionButton>}<ActionButton onClick={onClose}>{common.close}</ActionButton></div></>:<>
   <header className={s.catalogHeader}><h2><FileText size={18} aria-hidden="true"/> {state.preview?.name??t.add}</h2></header>
   <p className={s.muted}>{state.preview?`${state.preview.entryCount.toLocaleString(locale)} ${t.count}`:null}</p>
   <p><Eye size={16} aria-hidden="true"/> {t.view}</p><p className={s.muted}>{t.description}</p>
   {Boolean(state.preview?.samples.length)&&<dl className={s.previewSamples}>{state.preview?.samples.map((sample,index)=><div key={index}><dt>{sample.headword}</dt><dd>{sample.definition}</dd></div>)}</dl>}
   {state.preview?.alreadyAdded&&<p>{t.already}</p>}
   {state.status==='uncertain'&&<p role="alert">{t.uncertain}</p>}{state.status==='storage-error'&&<p role="alert">{common.failed}</p>}
   <div>{state.status==='uncertain'?<><ActionButton onClick={()=>void reconcile()}>{t.check}</ActionButton><ActionButton onClick={()=>void retry()}>{t.retry}</ActionButton></>:<ActionButton variant="primary" disabled={state.status==='saving'} data-onboarding="invitation-accept" onClick={()=>void accept()}><PendingLabel pending={state.status==='saving'}>{t.add}</PendingLabel></ActionButton>}
    <ActionButton disabled={state.status==='saving'||state.status==='uncertain'} onClick={onClose}>{common.cancel}</ActionButton></div>
  </>}
 </section>;
}
