'use client';
import React,{useRef,useState} from 'react';
import {SharedLabelGroups} from '@/components/library/sharing/SharedLabelGroups';
import {OwnedSharedCollections} from '@/components/library/sharing/OwnedSharedCollections';
import {ReceivedCollections} from '@/components/library/sharing/ReceivedCollections';
import {SearchField} from '@/components/practice/ui/SearchField';
import theme from '@/components/practice/ui/practiceTheme.module.css';
import organization from '@/components/library/organization/organization.module.css';
import filters from '@/components/practice/library/libraryFilters.module.css';
import overlays from '@/components/practice/library/libraryOverlays.module.css';
import bulk from '@/components/training/wordlist/wordsBulk.module.css';
import language from '@/components/practice/settings/languagePicker.module.css';
import source from '@/components/training/pilot/trainingSourcePicker.module.css';
/** Actual field styles, including enclosing specificity, without database/auth fixtures. */
export function SearchBoundaryPreview(){const searchInputRef=useRef<HTMLInputElement>(null);const [mode,setMode]=useState("light");return <main className={theme.theme} data-colour-mode={mode} data-testid="search-boundary-preview" style={{padding:24}}>
 <h1>Search boundary regression fixtures</h1><button onClick={()=>setMode("light")}>Use light theme</button><button onClick={()=>setMode("dark")}>Use dark theme</button>
 <div className={organization.sharedWorkspace} data-testid="received-row-preview">
 <SharedLabelGroups userId="fixture" locale="en" groups={[{labelId:'group',name:'333',collectionCount:0}]} view="received" onChanged={()=>{}} onOpenCollection={()=>{}}/>
 <ReceivedCollections userId="fixture" locale="en" active={false} embedded onOpen={()=>{}} onAdd={()=>{}} selection={{query:'',sort:'recent',searchInputRef}} catalogOverride={{status:'ready',revision:1,nextCursor:null,loadingMore:false,refresh:async()=>{},loadMore:async()=>{},collections:[{id:'collection',name:'firstXXX',createdAt:'2026-01-01',addedAt:'2026-01-01',ownerUserId:'author',role:'viewer',itemCount:7,labelIds:[],directSubscription:true,groups:[]}]}}/>
 </div>
 <div className={organization.sharedWorkspace} data-testid="owned-row-preview">
 <OwnedSharedCollections userId="fixture" locale="en" active={false} hasGroups onOpen={()=>{}} onChanged={()=>{}} selection={{query:'',sort:'recent',searchInputRef}} groupRows={<SharedLabelGroups userId="fixture" locale="en" groups={[{labelId:'12200000-0000-4000-8000-000000000001',name:'Owned 333',collectionCount:1}]} view="owned" onChanged={()=>{}} onOpenCollection={()=>{}}/>} catalogOverride={{status:'ready',nextCursor:null,loadingMore:false,refresh:async()=>{},loadMore:async()=>{},collections:[{id:'owned',name:'A long collection title about housing and living abroad',createdAt:'2026-01-01',itemCount:7,subscriberCount:1,directPublication:true,groups:[]}]}}/>
 </div>
 {['Words','Collections','Shared','Label assignment'].map(name=><section key={name} className={name==='Label assignment'?organization.editor:organization.organizer}><h2>{name}</h2><div className={organization.assignmentToolbar}><SearchField><input aria-label={name}/></SearchField></div></section>)}
 <section><h2>Other search surfaces</h2>
 <div className={organization.sidebar}><SearchField className={organization.labelSearch}><input aria-label="Label tree"/></SearchField></div>
 <div className={`${filters.sourceSearch} ${filters.sourceSearchOpen}`}><div><SearchField className={filters.sourceField}><input aria-label="Library filter"/></SearchField></div></div>
 <div className={overlays.sheet}><SearchField className={overlays.collectionSearch}><input aria-label="Collection membership"/></SearchField></div>
 <div className={bulk.dialog}><SearchField className={bulk.search}><input aria-label="Bulk collections"/></SearchField></div>
 <div className={language.picker}><SearchField className={language.searchField}><input aria-label="Languages"/></SearchField></div>
 <div className={`${source.searchReveal} ${source.searchOpen}`}><div><SearchField className={source.searchField}><input aria-label="Training sources"/></SearchField></div></div>
 </section>
 </main>;}
