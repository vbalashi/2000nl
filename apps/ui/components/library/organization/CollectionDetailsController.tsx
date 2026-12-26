'use client';
import {useUserEventHints} from "@/lib/events/userEventHints";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {platformV2AuthenticatedJsonHeaders} from '@/lib/platform/platformV2Http';
import {platformFetchWithTimeout} from '@/lib/platform/platformFetchWithTimeout';
import {parseDetailsRecord,type DetailsRecord} from '@/lib/collections/details/contract';
import type {CollectionDetailsPatch} from '@/lib/collections/details/model';
import type {OnboardingLanguage} from '@/lib/onboardingI18n';
import {organizationCopy} from './copy';
import {localizedSection} from '@/lib/i18n/catalog';
import {CollectionDetailsPanel, type CollectionDetailsPanelProps} from './CollectionDetailsPanel';
import {getUiMessages} from '@/lib/uiMessages';
import s from './organization.module.css';

// Only retain an owner's editor across a transient failure, and only after
// verifying the same signed-in account again. An access error always wins.
async function requestDetails(userId: string, url: string, init?: RequestInit) {
 const headers = await platformV2AuthenticatedJsonHeaders(userId);
 const response = await platformFetchWithTimeout(url, {
  ...init, headers, credentials:'same-origin', cache:'no-store',
 }).catch(() => null);
 const value = response?.ok ? parseDetailsRecord(await response.json()) : null;
 await platformV2AuthenticatedJsonHeaders(userId);
 const temporary = !response || response.status === 408 || response.status === 429 || response.status >= 500;
 return {status: response?.status, value, temporary};
}

type Props={active?:boolean;renderPanel?:(panel:CollectionDetailsPanelProps)=>React.ReactNode;userId:string;id:string;itemCount:number|null;labelNames:string[];canEditLabels:boolean;locale:OnboardingLanguage;isShared:boolean;onClose:()=>void;onLabels:(name:string)=>void;onOpen:(name:string)=>void;onChanged?:()=>void;onUnavailable?:()=>void};
export function CollectionDetailsController(props:Props){return <ScopedCollectionDetailsController key={`${props.userId}:${props.id}`} {...props}/>;}
function ScopedCollectionDetailsController(props:Props){
 const {userId,id,locale}=props;const t=organizationCopy(locale),copy=localizedSection('collectionDetails')[locale];
 const [record,setRecord]=useState<DetailsRecord|null>(null),[status,setStatus]=useState<'loading'|'ready'|'error'|'unavailable'|'invalid'|'conflict'|'saving'>('loading');
 const generation=useRef(0),mounted=useRef(true),saveBusy=useRef(false),callbacks=useRef(props);callbacks.current=props;
 const ownsRecord = useRef(false); ownsRecord.current = record?.isOwner === true;
 const read=useCallback(async(silent=false)=>{
  if(saveBusy.current)return null;const n=++generation.current;if(!silent){setRecord(null);setStatus('loading');}
  try{
   const {status,value,temporary}=await requestDetails(userId,`/api/library/collection-details?collectionId=${encodeURIComponent(id)}`);
   if(!mounted.current||n!==generation.current)return null;
   if(temporary && silent && ownsRecord.current){setStatus('error');return null;}
   if(status===401||status===404||status===403){setRecord(null);setStatus('unavailable');callbacks.current.onUnavailable?.();return null;}
   if(!value||value.id!==id.toLowerCase())throw new Error('unavailable');setRecord(value);setStatus(previous=>previous==='conflict'||previous==='invalid'?previous:'ready');return value;
  }catch{if(mounted.current&&n===generation.current){setRecord(null);setStatus('error');callbacks.current.onUnavailable?.();}return null;}
 },[userId,id]);
 const active = props.active ?? true;
 useUserEventHints(active ? userId : undefined, ['collections.changed'], () => read(true));
 useEffect(() => {
  const request = generation;
  mounted.current = true;
  return () => { mounted.current = false; request.current++; };
 }, []);
 useEffect(() => {
  if (!active) return;
  void read(true);
  const refresh = () => { if (document.visibilityState === 'visible') void read(true); };
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',refresh);
  const timer = window.setInterval(refresh,15000);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('focus',refresh);
    document.removeEventListener('visibilitychange',refresh);
  };
 }, [active,read]);
 const save=async(patch:CollectionDetailsPatch,expectedRevision:string)=>{
  if(!record?.isOwner||saveBusy.current)return false;saveBusy.current=true;const n=++generation.current;setStatus('saving');
  try{
   const {status,value,temporary}=await requestDetails(userId,'/api/library/collection-details',{
    method:'POST',body:JSON.stringify({collectionId:id,expectedRevision,patch}),
   });
   if(!mounted.current||n!==generation.current)return false;
   if(temporary && record.isOwner){setStatus('error');return false;}
   if(status===409){setStatus('conflict');return false;}
   if(status===400){setStatus('invalid');return false;}
   if(status===401||status===403||status===404){setRecord(null);setStatus('unavailable');callbacks.current.onUnavailable?.();return false;}
   if(!value||value.id!==id.toLowerCase())throw new Error('save');setRecord(value);setStatus('ready');props.onChanged?.();return true;
  }catch{if(mounted.current&&n===generation.current){setRecord(null);setStatus('error');callbacks.current.onUnavailable?.();}return false;}finally{saveBusy.current=false;}
 };
 if(!record)return <section className={s.editor}><header><h2>{t.collections}</h2><button onClick={props.onClose}>{t.close}</button></header><p role="status">{status==='loading'?<DelayedReadNotice><ReadPlaceholder label={t.loading}/></DelayedReadNotice>:props.renderPanel?(status==='unavailable'?getUiMessages(locale).library.materialUnavailable:getUiMessages(locale).librarySearch.error):t.unavailable}</p>{status!=='loading'&&<button onClick={()=>void read()}>{t.retry}</button>}</section>;
 const panel: CollectionDetailsPanelProps = {
  details: {
    id:record.id, name:record.name, description:record.description, itemCount:props.itemCount, revision:record.revision,
    source:record.source, sourceStatus:record.source?'available':'not-specified', persistence:'saved',
    capabilities:{canEditDetails:record.isOwner,canEditSource:record.isOwner,canEditLabels:props.canEditLabels},
  },
  labelNames:props.labelNames, locale, isShared:props.isShared, isReceived:!record.isOwner, onClose:props.onClose,
  onLabels:()=>props.onLabels(record.name), onOpen:()=>props.onOpen(record.name), onSave:save, saving:status==='saving',
  error:status==='conflict'?t.conflict:status==='invalid'?copy.invalid:status==='error'?t.failed:null,
  onRetry:status==='conflict'?async()=>{const current=await read(true);if(current)setStatus('ready');return current?.revision??null;}:undefined,
 };
 return <React.Fragment key={record.isOwner ? "owner" : "reader"}>{props.renderPanel ? props.renderPanel(panel) : <CollectionDetailsPanel {...panel}/>}</React.Fragment>;
}
