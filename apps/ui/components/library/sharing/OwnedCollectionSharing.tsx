'use client';
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import {ActionButton} from '@/components/practice/ui/ActionButton';
import { localizedSection, localizedField } from "@/lib/i18n/catalog";

import {localRecordSnapshotStore} from '@/lib/collections/sharing/corruptLocalRecord';
import {readOwnerShareJournal} from '@/lib/collections/sharing/ownerShareJournal';
import {readCollectionShareManagement} from '@/lib/collections/sharing/shareManagementClient';

import {CorruptLocalRecovery} from './CorruptLocalRecovery';
import {signalOnboarding} from '@/lib/onboarding/signals';
import React,{useEffect,useState,useRef} from 'react';
import {DialogSurface} from '@/components/practice/ui/DialogSurface';
import type {OnboardingLanguage} from '@/lib/onboardingI18n';
import {shareInvitationUrl} from '@/lib/collections/sharing/shareCode';
import {organizationCopy} from '../organization/copy';
import {useOwnedCollectionSharing} from './useOwnedCollectionSharing';
import overlays from '@/components/practice/library/libraryOverlays.module.css';
import s from '../organization/organization.module.css';
import {ShareInvitationFields,ShareManagementMenu} from './ShareInvitationFields';
import {previewCollectionBorrowedCopy} from '@/lib/collections/sharing/collectionBorrowedCopyClient';
import {BorrowedCollectionCopies} from './BorrowedCollectionCopies';
const copy=localizedSection("collectionSharing");
type SharingProps={userId:string;collectionId:string;name:string;locale:OnboardingLanguage;onClose:()=>void;initialAction?:'close'|null;onCopied?:(kind:'link'|'code')=>void};
export function OwnedCollectionSharing(props:SharingProps){
 const controller=useOwnedCollectionSharing(props.userId,props.collectionId);
 const [copies,setCopies]=useState(false),[checking,setChecking]=useState<'loading'|'error'|null>(null),request=useRef<AbortController|null>(null);
 useEffect(()=>{setChecking(null);setCopies(false);return()=>request.current?.abort();},[props.userId,props.collectionId]);
 const run=async(action:Parameters<typeof controller.run>[0])=>{
  if(action!=='open'||process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED!=='true'){await controller.run(action);return;}
  if(checking==='loading')return;
  request.current?.abort();const abort=new AbortController();request.current=abort;setChecking('loading');
  try{
   const preview=await previewCollectionBorrowedCopy(props.userId,props.collectionId,abort.signal);if(abort.signal.aborted)return;
   setChecking(null);if(preview.borrowedCount)setCopies(true);else await controller.run('open');
  }catch{if(!abort.signal.aborted)setChecking('error');}
 };
 const viewController={...controller,run,refresh:async()=>{setChecking(null);await controller.refresh();},state:checking?{key:controller.state.key,status:checking,data:null}:controller.state};
 return <><OwnedCollectionSharingView {...props} controller={viewController}/>{copies&&<BorrowedCollectionCopies userId={props.userId} scope={{kind:'collection',id:props.collectionId}} name={props.name} collections={[{id:props.collectionId,name:props.name,type:'user'}]} locale={props.locale} onClose={()=>{setCopies(false);void controller.refresh();}}/>}</>;
}
/** Same production dialog with its data/commands supplied by the caller. */
export function OwnedCollectionSharingView({userId,collectionId,name,locale,onClose,initialAction=null,controller,onCopied}:SharingProps&{controller:ReturnType<typeof useOwnedCollectionSharing>}){
 const {state,refresh,run,rejection}=controller;
 const [confirmation,setConfirmation]=useState<'open'|'rotate'|'close'|null>(initialAction),[notice,setNotice]=useState('');
 const [origin,setOrigin]=useState<string|null>(null);
 useEffect(()=>setOrigin(window.location.origin),[]);
 const t=copy[locale],common=organizationCopy(locale);
 const data=state.data,code=data?.invitationCode,link=code&&origin?shareInvitationUrl(code,origin):null;
 useBackLayer(Boolean(confirmation && data) && (state.status === "ready" || state.status === "storage-error"), () => setConfirmation(null), 2);
 const copyText=async(value:string,kind:'link'|'code')=>{try{await navigator.clipboard.writeText(value);setNotice(t.copied);onCopied?.(kind);signalOnboarding(kind==='link'?'link-copied':'code-copied');}catch{setNotice(t.copyFailed);}};
 return <DialogSurface className={overlays.dialog} aria-label={t.title} onDismiss={()=>{if(state.status!=='saving')onClose();}}><div className={`${s.editor} ${s.sharingAction}`}><CorruptLocalRecovery scopeKey={JSON.stringify([userId,collectionId])} storageKey={'2000nl.pending-owner-share.v1.'+encodeURIComponent(userId)} valid={raw=>['saving','uncertain'].includes(state.status)||Boolean(readOwnerShareJournal(localRecordSnapshotStore(raw),userId))} verify={async signal=>{await readCollectionShareManagement(userId,collectionId,signal);}} trigger={state.status} locale={locale} onClose={onClose} onReset={()=>{void refresh();}}/><header><h2>{t.title}</h2>{data?.isOpen&&['ready','storage-error'].includes(state.status)&&!confirmation&&<ShareManagementMenu locale={locale} onAction={setConfirmation}/>}</header><p>{name}</p>

 {rejection&&<p role="alert">{localizedField("collectionSharing", "rejected")[locale]}</p>}
 {state.status==='loading'?<DelayedReadNotice><ReadPlaceholder label={common.loading}/></DelayedReadNotice>:state.status==='error'?<><p role="alert">{t.readError}</p><button onClick={()=>void refresh()}>{common.retry}</button></>:state.status==='uncertain'?<><p role="alert">{t.uncertain}</p><button onClick={()=>void run('check')}>{t.check}</button><button onClick={()=>void run('retry')}>{t.retry}</button></>:state.status==='saving'?<ReadPlaceholder label={common.saving}/>:data?<>
 {state.status==='storage-error'&&<p role="alert">{common.failed}</p>}
 {confirmation?<><p>{confirmation==='rotate'?t.rotateNotice:confirmation==='close'?t.closeNotice:t.openNotice}</p><footer><ActionButton onClick={()=>setConfirmation(null)}>{common.cancel}</ActionButton><ActionButton variant="primary" data-onboarding="share-confirm" onClick={()=>{const action=confirmation;setConfirmation(null);void run(action);}}>{t.confirm}</ActionButton></footer></>:<>
 <p>{t.view} · {t.subscribers}: {data.subscriberCount.toLocaleString(locale)}</p>
 {data.isOpen?link&&code?<ShareInvitationFields link={link} code={code} locale={locale} onCopy={(value,kind)=>void copyText(value,kind)}/>:<DelayedReadNotice><ReadPlaceholder label={common.loading}/></DelayedReadNotice>:<button data-onboarding="share-open" onClick={()=>setConfirmation('open')}>{t.open}</button>}
 </>}
 </>:null}{notice&&<p role="status">{notice}</p>}<footer><ActionButton data-onboarding="share-close" disabled={state.status==='saving'} onClick={onClose}>{common.close}</ActionButton></footer></div></DialogSurface>;
}
