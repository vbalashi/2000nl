import {act,renderHook,waitFor} from '@testing-library/react';
import {beforeEach,expect,test,vi} from 'vitest';
const mock=vi.hoisted(()=>({read:vi.fn(),hint:undefined as undefined|(()=>Promise<void>)}));
vi.mock('@/lib/collections/sharing/personalCatalogClient',()=>({readPersonalCatalog:mock.read}));
vi.mock('@/lib/events/userEventHints',()=>({useUserEventHints:(_userId:unknown,_kinds:unknown,refresh:()=>Promise<void>)=>{mock.hint=refresh;}}));
import {usePersonalCollectionCatalog} from '@/components/library/organization/usePersonalCollectionCatalog';
const id=(n:number)=>`75600000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const row=(n:number)=>({id:id(n),name:`Lesson ${n}`,createdAt:'2026-01-01T00:00:00Z',ownership:n===1?'owned':'received',isShared:n!==1,itemCount:1,labelIds:[]});
const page=(n:number,revision=1,next=false)=>({revision,collections:[row(n)],nextCursor:next?{id:id(n),key:`lesson ${n}`,scope:'a'.repeat(64)}:null});
const input={userId:'reader',active:true,query:{query:'',sort:'name' as const,scope:'all' as const,labelId:null,languageCode:'nl',limit:1}};
beforeEach(()=>{vi.resetAllMocks();});
test('pages own and received resources together and restarts if label revision changes',async()=>{
 mock.read.mockResolvedValueOnce(page(1,1,true)).mockResolvedValueOnce(page(2,2)).mockResolvedValueOnce(page(3,2));
 const hook=renderHook(()=>usePersonalCollectionCatalog(input));await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
 await act(async()=>hook.result.current.loadMore());expect(hook.result.current.collections.map(row=>row.id)).toEqual([id(3)]);expect(mock.read.mock.calls[2][1].cursor).toBeNull();
});
test('account and language changes hide old rows before new reads settle',async()=>{
 let resolve!:(value:unknown)=>void;mock.read.mockResolvedValueOnce(page(1)).mockReturnValueOnce(new Promise(r=>resolve=r));
 const hook=renderHook(props=>usePersonalCollectionCatalog(props),{initialProps:input});await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
 hook.rerender({...input,userId:'other',query:{...input.query,languageCode:'en'}});expect(hook.result.current.collections).toEqual([]);
 await act(async()=>resolve(page(2)));await waitFor(()=>expect(hook.result.current.collections[0].id).toBe(id(2)));
});
test.each(['focus','hint'])('%s refresh retains ready rows until the authoritative replacement arrives',async(trigger)=>{
 let resolve!:(value:unknown)=>void;
 mock.read.mockResolvedValueOnce(page(1)).mockReturnValueOnce(new Promise(r=>resolve=r));
 const hook=renderHook(()=>usePersonalCollectionCatalog(input));
 await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
 act(()=>{if(trigger==='focus')window.dispatchEvent(new Event('focus'));else void mock.hint!();});
 expect(mock.read).toHaveBeenCalledTimes(2);
 expect(hook.result.current.status).toBe('ready');
 expect(hook.result.current.collections.map(row=>row.id)).toEqual([id(1)]);
 await act(async()=>resolve(page(2)));
 expect(hook.result.current.collections.map(row=>row.id)).toEqual([id(2)]);
});
test('failed background read clears rows rather than retaining potentially revoked content',async()=>{
 let reject!:(error:Error)=>void;
 mock.read.mockResolvedValueOnce(page(1)).mockReturnValueOnce(new Promise((_resolve,r)=>reject=r));
 const hook=renderHook(()=>usePersonalCollectionCatalog(input));
 await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
 act(()=>window.dispatchEvent(new Event('focus')));
 await act(async()=>reject(new Error('catalog_unavailable')));
 expect(hook.result.current.status).toBe('error');
 expect(hook.result.current.collections).toEqual([]);
});
test('query change hides ready rows even while a same-scope refresh is pending',async()=>{
 mock.read.mockResolvedValueOnce(page(1)).mockImplementation(()=>new Promise(()=>{}));
 const hook=renderHook(props=>usePersonalCollectionCatalog(props),{initialProps:input});
 await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
 act(()=>window.dispatchEvent(new Event('focus')));
 hook.rerender({...input,query:{...input.query,query:'other'}});
 expect(hook.result.current.status).toBe('loading');
 expect(hook.result.current.collections).toEqual([]);
});

test('ownership change clears old rows and cursor and fences a late previous-kind refresh',async()=>{
 let settleOld!:(value:unknown)=>void,settleNew!:(value:unknown)=>void;
 mock.read.mockResolvedValueOnce(page(1,1,true)).mockReturnValueOnce(new Promise(resolve=>settleOld=resolve)).mockReturnValueOnce(new Promise(resolve=>settleNew=resolve));
 const hook=renderHook((props:{ownership:'all'|'owned'|'received'})=>usePersonalCollectionCatalog({...input,query:{...input.query,ownership:props.ownership}}),{initialProps:{ownership:'all'}});
 await waitFor(()=>expect(hook.result.current.status).toBe('ready'));act(()=>window.dispatchEvent(new Event('focus')));await waitFor(()=>expect(mock.read).toHaveBeenCalledTimes(2));
 hook.rerender({ownership:'received'});expect(hook.result.current.collections).toEqual([]);
 await waitFor(()=>expect(mock.read).toHaveBeenCalledTimes(3));expect(mock.read.mock.calls[2][1]).toMatchObject({ownership:'received',cursor:null});expect(mock.read.mock.calls[1][2].aborted).toBe(true);
 await act(async()=>settleOld(page(1)));expect(hook.result.current.collections).toEqual([]);
 await act(async()=>settleNew(page(2)));expect(hook.result.current.collections[0].ownership).toBe('received');
});

test('merges visible group branches across pages and resets on an author catalog revision change',async()=>{
 const root={id:id(10),name:'Group',parentId:null};
 const groupPage=(n:number,revision:number,next=false)=>{
  const branch={id:id(n+10),name:`Branch ${n}`,parentId:root.id};
  return {...page(n,1,next),groupTree:{revision,labels:[root,branch],placements:{[id(n)]:[branch.id]}}};
 };
 mock.read.mockResolvedValueOnce(groupPage(2,1,true))
  .mockResolvedValueOnce(groupPage(3,1,true))
  .mockResolvedValueOnce(groupPage(4,2))
  .mockResolvedValueOnce(groupPage(2,2));
 const hook=renderHook(()=>usePersonalCollectionCatalog({...input,query:{...input.query,scope:'group',labelId:root.id}}));
 await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
 await act(async()=>hook.result.current.loadMore());
 expect(hook.result.current.groupTree?.labels.map(label=>label.id)).toEqual([id(10),id(12),id(13)]);
 expect(hook.result.current.groupTree?.placements).toEqual({[id(2)]:[id(12)],[id(3)]:[id(13)]});
 await act(async()=>hook.result.current.loadMore());
 expect(mock.read.mock.calls[3][1].cursor).toBeNull();
 expect(hook.result.current.groupTree).toEqual(groupPage(2,2).groupTree);
 expect(hook.result.current.collections.map(collection=>collection.id)).toEqual([id(2)]);
});

test('retained catalog revalidates after a trip to Words and clears a revoked result',async()=>{
  let resolve!:(value:unknown)=>void;
  mock.read.mockResolvedValueOnce(page(1)).mockReturnValueOnce(new Promise(r=>resolve=r));
  const hook=renderHook(props=>usePersonalCollectionCatalog(props),{initialProps:{...input,retainOnHide:true}});
  await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
  hook.rerender({...input,retainOnHide:true,active:false});
  expect(mock.read).toHaveBeenCalledTimes(1);
  expect(hook.result.current.collections[0].id).toBe(id(1));
  hook.rerender({...input,retainOnHide:true,active:true});
  expect(hook.result.current.collections[0].id).toBe(id(1));
  expect(mock.read).toHaveBeenCalledTimes(2);
  await act(async()=>resolve({...page(1),collections:[]}));
  expect(hook.result.current.collections).toEqual([]);
  hook.rerender({...input,userId:"other",retainOnHide:true,active:false});
  expect(hook.result.current.collections).toEqual([]);
});

test('returning to a paged catalog replaces every page together and does not lose the last opened row',async()=>{
  let finish!:(value:unknown)=>void;
  mock.read.mockResolvedValueOnce(page(1,1,true)).mockResolvedValueOnce(page(2))
    .mockResolvedValueOnce(page(3,2,true)).mockReturnValueOnce(new Promise(resolve=>finish=resolve));
  const options={...input,retainOnHide:true};
  const hook=renderHook(props=>usePersonalCollectionCatalog(props),{initialProps:options});
  await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
  await act(async()=>hook.result.current.loadMore());
  hook.rerender({...options,active:false});
  hook.rerender(options);
  await waitFor(()=>expect(mock.read).toHaveBeenCalledTimes(4));
  expect(hook.result.current.collections.map(item=>item.id)).toEqual([id(1),id(2)]);
  expect(mock.read.mock.calls[3][1].cursor).toEqual(page(3,2,true).nextCursor);
  await act(async()=>finish(page(2,2)));
  expect(hook.result.current.collections.map(item=>item.id)).toEqual([id(3),id(2)]);
});
