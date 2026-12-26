'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useUserEventHints} from '@/lib/events/userEventHints';
import {readPersonalCatalog} from '@/lib/collections/sharing/personalCatalogClient';
import {parsePersonalCatalogQuery,type PersonalCatalogQuery,type PersonalCatalogPage} from '@/lib/collections/sharing/personalCatalogContract';
type State=PersonalCatalogPage&{key:string;status:'idle'|'loading'|'ready'|'error';loadingMore:boolean};
const empty=(key:string,status:State['status']):State=>({key,status,revision:0,collections:[],nextCursor:null,loadingMore:false});
export function usePersonalCollectionCatalog(input:{userId:string;active:boolean;retainOnHide?:boolean;query:Omit<PersonalCatalogQuery,'cursor'>}){
 const query=parsePersonalCatalogQuery({...input.query,cursor:null}),key=JSON.stringify([input.userId,input.retainOnHide ? null : input.active,query]);
 const current=useRef({key,...input,query});current.current={key,...input,query};
 const [state,setState]=useState<State>(()=>empty('','idle')),latest=useRef(state);
 const request=useRef<AbortController|null>(null),sequence=useRef(0),cursors=useRef(new Set<string>());
 const commit=useCallback((next:State)=>{latest.current=next;setState(next);},[]);
 const load=useCallback(async function run(append:boolean):Promise<void>{
  const scope=current.current,base=latest.current;
  if(append&&(request.current||base.key!==scope.key||base.status!=='ready'||!base.nextCursor))return;
  request.current?.abort();const generation=++sequence.current;
  if(!scope.active||!scope.userId){
   // A trip to Words hides the already mounted catalog. Revalidate it on
   // return without first destroying the selected pane and its scroll position.
   if(scope.userId&&scope.retainOnHide&&base.key===scope.key&&base.status==='ready')commit({...base,loadingMore:false});
   else commit(empty(scope.key,'idle'));
   return;
  }
  if(!scope.query){commit(empty(scope.key,'error'));return;}
  const abort=new AbortController();request.current=abort;
  const valid=()=>!abort.signal.aborted&&current.current.active&&current.current.key===scope.key&&sequence.current===generation;
  const sameScope = base.key === scope.key && base.status === 'ready';
  if (append) commit({...base,loadingMore:true});
  else {
    cursors.current.clear();
    commit(sameScope ? {...base,loadingMore:false} : empty(scope.key,'loading'));
  }
  try {
    // Rebuild only as many pages as the reader opened. Publish one coherent
    // replacement so a background refresh cannot clamp the catalog's scroll.
    const pages = !append && sameScope && scope.retainOnHide
      ? Math.max(1, Math.ceil(base.collections.length / scope.query.limit)) : 1;
    let combined: PersonalCatalogPage | undefined = append ? base : undefined;
    for (let index = 0; index < pages; index++) {
      const cursor = combined?.nextCursor ?? null;
      if (cursor) cursors.current.add(JSON.stringify(cursor));
      const page = await readPersonalCatalog(scope.userId,{...scope.query,cursor},abort.signal);
      if (!valid()) return;
      if (combined && (page.revision !== combined.revision || page.groupTree?.revision !== combined.groupTree?.revision)) {
        if (append) { await run(false); return; }
        throw new Error('catalog_changed_during_refresh');
      }
      if (page.nextCursor && cursors.current.has(JSON.stringify(page.nextCursor))) throw new Error('catalog_cursor_cycle');
      const groupTree = combined?.groupTree && page.groupTree ? {
        ...page.groupTree,
        labels:[...new Map([...combined.groupTree.labels,...page.groupTree.labels].map(label=>[label.id,label])).values()],
        placements:{...combined.groupTree.placements,...page.groupTree.placements}
      } : page.groupTree;
      const collections = [...new Map([...(combined?.collections ?? []),...page.collections].map(row=>[row.id,row])).values()];
      combined = {...page,groupTree,collections};
      if (!page.nextCursor) break;
    }
    if (combined) commit({...combined,key:scope.key,status:'ready',loadingMore:false});
  }catch{if(valid())commit(empty(scope.key,'error'));}
  finally{if(request.current===abort)request.current=null;}
 },[commit]);
 const refresh=useCallback(()=>load(false),[load]),loadMore=useCallback(()=>load(true),[load]);
 useEffect(()=>{void refresh();return()=>request.current?.abort();},[key,refresh,input.active]);
 useUserEventHints(input.active?input.userId:undefined,['collections.changed'],refresh);
 useEffect(()=>{if(!input.active)return;const focus=()=>void refresh();window.addEventListener('focus',focus);return()=>window.removeEventListener('focus',focus);},[input.active,refresh]);
 return {...(state.key===key?state:empty(key,!input.active?'idle':query?'loading':'error')),refresh,loadMore};
}
