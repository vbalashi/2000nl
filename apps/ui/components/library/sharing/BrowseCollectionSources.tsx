'use client';
import { ReadPlaceholder, PendingLabel } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import React from 'react';
import {localizedField} from '@/lib/i18n/catalog';
import type {SourceKind} from '@/components/practice/ui/SourceTypeControl';
import {BookOpen,Layers,Folder,Check,Share2} from 'lucide-react';
import {usePersonalCollectionCatalog} from '../organization/usePersonalCollectionCatalog';
import {organizationCopy} from '../organization/copy';
import type {OnboardingLanguage} from '@/lib/onboardingI18n';
import {librarySourceMatches,type LibraryFilterOption} from '@/components/practice/library/LibraryFilters';
import type {PersonalCollection} from '@/lib/collections/sharing/personalCatalogContract';
import f from '@/components/practice/library/libraryFilters.module.css';
export function BrowseCollectionSources({userId,language,query,options,curatedIds,selected,select,onSelect,locale,sourceKeys,filterAvailableSources=false,kind='all'}:{userId:string;language:string;query:string;options:LibraryFilterOption[];curatedIds:string[];selected:string|null;select:(id:string|null)=>void;onSelect:(row:PersonalCollection)=>void;locale:OnboardingLanguage;sourceKeys?:Set<string>|null;filterAvailableSources?:boolean;kind?:SourceKind}){
 const catalog=usePersonalCollectionCatalog({userId,active:kind!=='dictionary'&&kind!=='label',query:{ownership:kind==='shared'?'received':kind==='collection'?'owned':'all',query,sort:'name',scope:'all',labelId:null,languageCode:language,limit:50}}),copy=organizationCopy(locale);
 const showCollections=kind!=='dictionary'&&kind!=='label';
 const visibleCollections = catalog.collections.filter(row =>
   (!filterAvailableSources || sourceKeys?.has("collection:" + row.id)) &&
   (kind==='all'||(kind==='shared'?row.ownership==='received':kind==='collection'&&row.ownership!=='received')));
 const base=options.filter(option=>librarySourceMatches(kind,option)).filter(option=>!option.id?.startsWith('collection:')||curatedIds.includes(option.id.slice(11))).filter(option=>option.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
 return <>{base.map(option=><button type="button" key={option.id??'all'} className={f.sourceOption} aria-label={option.label} aria-pressed={selected===option.id} onClick={()=>select(option.id)}><span className={f.sourceName}>{option.id?.startsWith('label:')?<Folder size={15}/>:option.id?.startsWith('collection:')?<Layers size={15}/>:option.id?<BookOpen size={15}/>:null}{option.label}</span><span className={f.sourceMeta}>{selected===option.id&&<Check size={14}/>}<small>{option.id&&!option.id.startsWith('label:')?localizedField('sourcePicker',option.id.startsWith('dictionary:')?'dictionarySingular':'collectionSingular')[locale]:null}</small></span></button>)}
 {visibleCollections.map(row=><button type="button" key={row.id} className={f.sourceOption} aria-label={row.name} aria-pressed={selected==='collection:'+row.id} onClick={()=>{onSelect(row);select('collection:'+row.id);}}><span className={f.sourceName}>{row.ownership==='received'?<Share2 size={15} aria-label={copy.shared}/>:<Layers size={15}/>}<span>{row.name}</span></span><span className={f.sourceMeta}>{selected==='collection:'+row.id&&<Check size={14}/>}<small>{localizedField('sourcePicker',row.ownership==='received'?'sharedSingular':'collectionSingular')[locale]}</small></span></button>)}
 {showCollections&&catalog.status==='loading'&&<DelayedReadNotice><ReadPlaceholder label={copy.loading}/></DelayedReadNotice>}{showCollections&&catalog.status==='error'&&<p role="alert">{copy.error}<button type="button" onClick={()=>void catalog.refresh()}>{copy.retry}</button></p>}
 {showCollections&&catalog.nextCursor&&<button type="button" className={f.reset} disabled={catalog.loadingMore} onClick={()=>void catalog.loadMore()}><PendingLabel pending={catalog.loadingMore}>{copy.moreResults}</PendingLabel></button>}
 {(!filterAvailableSources||sourceKeys)&&!base.length&&(!showCollections||catalog.status==='ready'&&!catalog.nextCursor&&!visibleCollections.length)&&<p>{copy.noResults}</p>}</>;
}
