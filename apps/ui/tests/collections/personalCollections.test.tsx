import React from "react";
import {afterEach,beforeAll, beforeEach, expect, test, vi} from "vitest";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {PersonalCollections} from "@/components/library/organization/PersonalCollections";
import {LabelsRequestError} from "@/lib/collections/labels/client";
const {request,create,detailsFetch,personalCatalog,readWords} = vi.hoisted(()=>({readWords:vi.fn(),request:vi.fn(),create:vi.fn(),detailsFetch:vi.fn(),personalCatalog:vi.fn()}));
vi.mock("@/components/training/library-v2/LibraryWordDetail",()=>({LibraryWordDetail:({entryId}:{entryId:string})=><p>Article {entryId}</p>}));
vi.mock("@/components/training/wordlist/WordDetailDrawer",()=>({WordDetailDrawer:()=>null}));
vi.mock("@/lib/collections/useCollectionWords",()=>({useCollectionWords:readWords,useCollectionCoverage:readWords}));
vi.mock('@/lib/platform/platformV2Http',()=>({platformV2AuthenticatedJsonHeaders:vi.fn().mockResolvedValue({})}));
vi.mock('@/lib/platform/platformFetchWithTimeout',()=>({platformFetchWithTimeout:detailsFetch}));
vi.mock("@/lib/collections/labels/client",()=>({requestLabels:request,LabelsRequestError:class extends Error {constructor(readonly code:string){super(code);}}}));
vi.mock("@/lib/training/listService",()=>({createUserList:create,updateUserList:vi.fn(),deleteUserList:vi.fn()}));
vi.mock('@/components/library/sharing/useLabelSharingCatalog',()=>({useLabelSharingCatalog:()=>({status:'ready',data:{owned:[],received:[{labelId:'00000000-0000-4000-8000-000000000099',name:'Received group',collectionCount:0}]},refresh:vi.fn()})}));
vi.mock('@/components/library/organization/usePersonalCollectionCatalog',()=>({usePersonalCollectionCatalog:personalCatalog}));
afterEach(()=>{vi.unstubAllEnvs();});
const labelId="00000000-0000-4000-8000-000000000001";
const collectionId="00000000-0000-4000-8000-000000000002";
const snapshot={revision:4,labels:[{id:labelId,parent_id:null,name:"YouTube",description:null,created_at:"2026-10-25",updated_at:"2026-10-25"}],assignments:[{label_id:labelId,collection_id:collectionId}]};
const props={active:true,userId:"owner",language:"nl",locale:"en" as const,collections:[{id:collectionId,name:"My lesson",type:"user" as const,item_count:2}],onReload:vi.fn().mockResolvedValue(undefined),onOpen:vi.fn()};
beforeAll(()=>{HTMLDialogElement.prototype.showModal=function(){this.setAttribute("open","");};HTMLDialogElement.prototype.close=function(){this.removeAttribute("open");};});
beforeEach(()=>{vi.clearAllMocks();readWords.mockReturnValue({status:"ready",words:[],total:0,known:0});personalCatalog.mockImplementation((input)=>({status:'ready',collections:input.query.scope==='group'?[{id:'00000000-0000-4000-8000-000000000098',name:'Group lesson',createdAt:'2026-01-01T00:00:00Z',ownership:'received',isShared:true,itemCount:2,labelIds:[]}]:[],revision:0,nextCursor:null,loadingMore:false,refresh:vi.fn(),loadMore:vi.fn()}));request.mockResolvedValue(snapshot);detailsFetch.mockResolvedValue(Response.json({id:collectionId,name:"My lesson",description:null,source:null,revision:"0",isOwner:true}));});
test("unlabelled projection changes only display; open keeps exact collection identity",async()=>{
 render(<PersonalCollections {...props}/>);await screen.findByText("My lesson");
 fireEvent.click(screen.getByRole("button",{name:"Unlabelled"}));expect(screen.queryByText("My lesson")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"All collections"}));fireEvent.click(screen.getByRole("button",{name:"My lesson"}));
 expect(props.onOpen).not.toHaveBeenCalled();
 const details=screen.getByRole("complementary",{name:"Collections"});
 fireEvent.click(await within(details).findByRole("button",{name:"View in Words"}));
 expect(props.onOpen).toHaveBeenCalledWith(props.collections[0]);expect(request).toHaveBeenCalledTimes(1);
});
test("409 preserves draft and rereads without automatic write replay",async()=>{
 request.mockImplementation((_signal,mutation)=>mutation?Promise.reject(new LabelsRequestError("conflict")):Promise.resolve(snapshot));
 render(<PersonalCollections {...props}/>);await screen.findByText("My lesson");fireEvent.click(screen.getByRole("button",{name:"New label"}));
 const dialog=screen.getByRole("dialog");fireEvent.change(within(dialog).getByLabelText("Name"),{target:{value:"Draft label"}});fireEvent.click(within(dialog).getByRole("button",{name:"Save"}));
 await within(dialog).findByRole("alert");expect(within(dialog).getByLabelText("Name")).toHaveValue("Draft label");
 expect(request.mock.calls.filter(call=>call[1])).toHaveLength(1);expect(request.mock.calls.find(call=>call[1])?.[1]).toMatchObject({expectedRevision:4,operation:{type:"create",name:"Draft label"}});
});
test("failed load is not presented as an empty collection catalog",async()=>{
 request.mockRejectedValue(new LabelsRequestError("unavailable"));render(<PersonalCollections {...props}/>);
 expect(await screen.findByRole("alert")).toHaveTextContent("not available");expect(screen.queryByText("No collections yet")).toBeNull();
});
test("duplicate submit cannot create a second collection while pending",async()=>{
 let finish:(value:unknown)=>void=()=>{};create.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
 render(<PersonalCollections {...props}/>);await screen.findByText("My lesson");fireEvent.click(screen.getByRole("button",{name:"New collection"}));
 const dialog=screen.getByRole("dialog");fireEvent.change(within(dialog).getByLabelText("Name"),{target:{value:"New lesson"}});
 const form=dialog.querySelector("form")!;fireEvent.submit(form);fireEvent.submit(form);expect(create).toHaveBeenCalledTimes(1);
 finish({...props.collections[0],name:"New lesson"});await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
});

test("renaming the selected root label preserves its explicit null parent",async()=>{
 request.mockImplementation((_signal,mutation)=>Promise.resolve(mutation?{...snapshot,revision:5}:snapshot));
 render(<PersonalCollections {...props}/>);await screen.findByText("My lesson");
 fireEvent.click(screen.getByRole("button",{name:/^YouTube$/}));
 fireEvent.click(screen.getByRole("button",{name:"More actions: YouTube"}));
 fireEvent.click(screen.getByRole("menuitem",{name:"Edit label"}));
 const dialog=screen.getByRole("dialog");
 expect(within(dialog).getByRole("button",{name:"Parent label: No parent"})).toHaveTextContent("No parent");
 fireEvent.change(within(dialog).getByLabelText("Name"),{target:{value:"Renamed"}});
 fireEvent.click(within(dialog).getByRole("button",{name:"Save"}));
 await waitFor(()=>expect(request.mock.calls.find(call=>call[1])?.[1]).toMatchObject({operation:{type:"update",id:labelId,parent_id:null,name:"Renamed"}}));
});


test("label View words preserves aggregate identity without changing assignments",async()=>{
 const onOpenLabel=vi.fn();render(<PersonalCollections {...props} onOpenLabel={onOpenLabel}/>);
 await screen.findByText("My lesson");
 fireEvent.click(screen.getByRole("button",{name:"More actions: YouTube"}));
 fireEvent.click(screen.getByRole("menuitem",{name:"View words"}));
 expect(onOpenLabel).toHaveBeenCalledWith(snapshot.labels[0]);
 expect(request.mock.calls.filter(call=>call[1])).toHaveLength(0);
});

test("details clear on account change and stay open when a row disappears from the catalog",async()=>{
 const view=render(<PersonalCollections {...props}/>);await screen.findByText("My lesson");
 fireEvent.click(screen.getByRole("button",{name:"My lesson"}));
 expect(screen.getByRole("complementary",{name:"Collections"})).toBeInTheDocument();
 view.rerender(<PersonalCollections {...props} userId="another-owner"/>);
 expect(screen.queryByRole("complementary",{name:"Collections"})).toBeNull();
 view.rerender(<PersonalCollections {...props}/>);await screen.findByRole("button",{name:"My lesson"});
 fireEvent.click(screen.getByRole("button",{name:"My lesson"}));
 view.rerender(<PersonalCollections {...props} collections={[]}/>);
 expect(screen.getByRole("complementary",{name:"Collections"})).toBeInTheDocument();
});

test("changing label scope closes details and does not reopen them on return",async()=>{
 render(<PersonalCollections {...props}/>);await screen.findByRole("button",{name:"My lesson"});
 fireEvent.click(screen.getByRole("button",{name:"My lesson"}));
 expect(screen.getByRole("complementary",{name:"Collections"})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Unlabelled"}));
 expect(screen.queryByRole("complementary",{name:"Collections"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:/^YouTube$/}));
 expect(screen.getByRole("button",{name:"My lesson"})).toBeInTheDocument();
 expect(screen.queryByRole("complementary",{name:"Collections"})).toBeNull();
});

test("saving labels leaves details open even after removing the current scope label",async()=>{
 request.mockImplementation((_signal,mutation)=>Promise.resolve(mutation?{...snapshot,revision:5,assignments:[]}:snapshot));
 render(<PersonalCollections {...props}/>);await screen.findByRole("button",{name:"My lesson"});
 fireEvent.click(screen.getByRole("button",{name:/^YouTube$/}));
 fireEvent.click(screen.getByRole("button",{name:"My lesson"}));
 const pane=within(screen.getByRole("complementary",{name:"Collections"}));
 fireEvent.click(await pane.findByRole("button",{name:"About"}));
 fireEvent.click(pane.getByRole("button",{name:"Edit labels"}));
 const dialog=screen.getByRole("dialog");
 expect(screen.getByRole("complementary",{name:"Collections"})).toBeInTheDocument();
 fireEvent.click(within(dialog).getByRole("checkbox",{name:"YouTube"}));
 fireEvent.click(within(dialog).getByRole("button",{name:"Save"}));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(screen.getByRole("complementary",{name:"Collections"})).toBeInTheDocument();
 expect(request.mock.calls.find(call=>call[1])?.[1].operation).toMatchObject({type:"set-collection-labels",label_ids:[]});
});

test("label search preserves hidden selected assignments",async()=>{
 const otherId="00000000-0000-4000-8000-000000000003";
 request.mockResolvedValue({...snapshot,labels:[...snapshot.labels,{...snapshot.labels[0],id:otherId,name:"Books"}]});
 render(<PersonalCollections {...props}/>);await screen.findByRole("button",{name:"My lesson"});
 fireEvent.click(screen.getByRole("button",{name:"My lesson"}));
 const pane=within(screen.getByRole("complementary",{name:"Collections"}));
 fireEvent.click(await pane.findByRole("button",{name:"About"}));
 fireEvent.click(pane.getByRole("button",{name:"Edit labels"}));
 const dialog=screen.getByRole("dialog");
 expect(within(dialog).getByRole("searchbox",{name:"Search labels"})).toBeVisible();
 expect(within(dialog).getByRole("heading",{name:'Labels for “My lesson”'})).toBeInTheDocument();
 fireEvent.change(within(dialog).getByRole("searchbox",{name:"Search labels"}),{target:{value:"missing-label"}});
 expect(within(dialog).getByText("No matching labels")).toBeInTheDocument();
 expect(within(dialog).queryByText("No collections found")).not.toBeInTheDocument();
 fireEvent.change(within(dialog).getByRole("searchbox",{name:"Search labels"}),{target:{value:"Books"}});
 expect(within(dialog).queryByRole("checkbox",{name:"YouTube"})).toBeNull();
 fireEvent.click(within(dialog).getByRole("checkbox",{name:"Books"}));
 fireEvent.click(within(dialog).getByRole("button",{name:"Save"}));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(request.mock.calls.find(call=>call[1])?.[1].operation.label_ids).toEqual([labelId,otherId]);
});

test('Escape dismisses an inner dialog before the collection details',async()=>{
 render(<PersonalCollections {...props}/>);await screen.findByRole('button',{name:'My lesson'});
 fireEvent.click(screen.getByRole('button',{name:'My lesson'}));
 const details=await screen.findByRole('complementary',{name:'Collections'});
 const nested=document.createElement('dialog');nested.setAttribute('open','');details.appendChild(nested);
 fireEvent.keyDown(nested,{key:'Escape'});
 expect(details).toBeInTheDocument();nested.remove();
 fireEvent.keyDown(window,{key:'Escape'});
 expect(screen.queryByRole('complementary',{name:'Collections'})).toBeNull();
});

for(const mobile of [false,true])test(`received group selects the normal results area ${mobile?'from the mobile picker':'from the sidebar'}`,async()=>{
 vi.stubEnv('NEXT_PUBLIC_LABEL_SHARING_ENABLED','true');vi.stubEnv('NEXT_PUBLIC_COLLECTION_SHARING_ENABLED','true');
 render(<PersonalCollections {...props}/>);await screen.findByRole('button',{name:'Received group'});
 if(mobile){const scopeButton=screen.getAllByRole('button',{name:'All collections'}).find(button=>!button.hasAttribute('aria-pressed'))!;fireEvent.click(scopeButton);const scope=screen.getByRole('dialog',{name:'Choose a label'});fireEvent.click(within(scope).getByRole('button',{name:'Received group'}));}
 else fireEvent.click(screen.getByRole('button',{name:'Received group'}));
 expect(screen.queryByRole('dialog')).toBeNull();expect(within(screen.getByRole('region',{name:'Collections'})).getByRole('button',{name:'Group lesson'})).toBeInTheDocument();
 expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({scope:'group',labelId:'00000000-0000-4000-8000-000000000099',languageCode:'nl'});
 expect(screen.queryByRole('button',{name:'New collection'})).toBeNull();
 fireEvent.change(screen.getByRole('textbox',{name:'Search collections'}),{target:{value:'lesson'}});
 expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({scope:'group',query:'lesson'});
});

 test('received group scope cannot carry across accounts',async()=>{
 vi.stubEnv('NEXT_PUBLIC_LABEL_SHARING_ENABLED','true');vi.stubEnv('NEXT_PUBLIC_COLLECTION_SHARING_ENABLED','true');
 const view=render(<PersonalCollections {...props}/>);fireEvent.click(await screen.findByRole('button',{name:'Received group'}));
 expect(personalCatalog.mock.calls.at(-1)?.[0].query.scope).toBe('group');
 view.rerender(<PersonalCollections {...props} userId="different-account"/>);
 expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({scope:'all',labelId:null});
 expect(screen.queryByRole('button',{name:'Group lesson'})).toBeNull();
 });

test('external group requests select the same account-bound catalog scope and can return to an owned label',async()=>{
 vi.stubEnv('NEXT_PUBLIC_LABEL_SHARING_ENABLED','true');vi.stubEnv('NEXT_PUBLIC_COLLECTION_SHARING_ENABLED','true');
 const group={userId:props.userId,id:'00000000-0000-4000-8000-000000000099',name:'Received group',kind:'group' as const,request:1};
 const view=render(<PersonalCollections {...props} scopeRequest={group}/>);
 await waitFor(()=>expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({scope:'group',labelId:group.id}));
 fireEvent.change(screen.getByRole('textbox',{name:'Search collections'}),{target:{value:'lesson'}});
 view.rerender(<PersonalCollections {...props} scopeRequest={group}/>);
 expect(screen.getByRole('textbox',{name:'Search collections'})).toHaveValue('lesson');
 view.rerender(<PersonalCollections {...props} scopeRequest={{userId:props.userId,id:labelId,name:'YouTube',kind:'label',request:2}}/>);
 await waitFor(()=>expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({scope:'label',labelId,query:''}));
 view.rerender(<PersonalCollections {...props} scopeRequest={{...group,request:3}}/>);
 await waitFor(()=>expect(personalCatalog.mock.calls.at(-1)?.[0].query.scope).toBe('group'));
 view.rerender(<PersonalCollections {...props} userId="different-account" scopeRequest={group}/>);
 expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({scope:'all',labelId:null});
});

test('View words on a received label closes the mobile picker and opens the full group',async()=>{
 vi.stubEnv('NEXT_PUBLIC_LABEL_SHARING_ENABLED','true');
 vi.stubEnv('NEXT_PUBLIC_COLLECTION_SHARING_ENABLED','true');
 const onOpenLabel=vi.fn();
 render(<PersonalCollections {...props} onOpenLabel={onOpenLabel}/>);
 await screen.findByRole('button',{name:'Received group'});
 const scopeButton=screen.getAllByRole('button',{name:'All collections'}).find(button=>!button.hasAttribute('aria-pressed'))!;
 fireEvent.click(scopeButton);
 const picker=screen.getByRole('dialog',{name:'Choose a label'});
 fireEvent.click(within(picker).getByRole('button',{name:'More actions: Received group'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'View words'}));
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(onOpenLabel).toHaveBeenCalledWith({id:'00000000-0000-4000-8000-000000000099',name:'Received group'});
});

test("ownership shortcuts filter the catalog before paging and never act as label IDs",async()=>{
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED","true");
  render(<PersonalCollections {...props}/>);
  fireEvent.click(await screen.findByRole("button",{name:"My collections"}));
  expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({ownership:"owned",scope:"all",labelId:null});
  expect(screen.getByRole("button",{name:"New collection"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Added by me",pressed:false}));
  expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({ownership:"received",scope:"all",labelId:null});
  expect(screen.queryByRole("button",{name:"New collection"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"YouTube"}));
  expect(personalCatalog.mock.calls.at(-1)?.[0].query).toMatchObject({ownership:"all",scope:"label",labelId});
});

test("two Back and Forward steps restore the same collection filter and exact article", async () => {
  await waitFor(()=>expect(history.state?.__backLayer).toBeFalsy());
  readWords.mockReturnValue({status:"ready",total:2,known:1,words:[
    {id:"meaning1",word:"bank",definition:"money",known:false},
    {id:"meaning2",word:"bank",definition:"seat",known:true},
  ]});
  detailsFetch.mockImplementation(async()=>Response.json({id:collectionId,name:"My lesson",description:null,source:null,revision:"0",isOwner:true}));
  render(<PersonalCollections {...props}/>);
  fireEvent.click(await screen.findByRole("button",{name:"My lesson"}));
  fireEvent.click(await screen.findByRole("button",{name:"Remaining 1"}));
  fireEvent.click(screen.getByText("money"));
  expect(screen.getByText("Article meaning1")).toBeVisible();
  await waitFor(()=>expect(history.state?.__backLayer).toBe(2));
  act(()=>history.back());
  await waitFor(()=>expect(screen.queryByText("Article meaning1")).toBeNull());
  act(()=>history.back());
  await waitFor(()=>expect(screen.queryByRole("complementary",{name:"Collections"})).toBeNull());
  act(()=>history.forward());
  expect(await screen.findByRole("button",{name:"Remaining 1",pressed:true})).toBeVisible();
  act(()=>history.forward());
  expect(await screen.findByText("Article meaning1")).toBeVisible();
  expect(screen.queryByText("Article meaning2")).toBeNull();
});


test("the pinned starter shows available unique meanings rather than the raw membership count",async()=>{
 readWords.mockReturnValue({status:"ready",words:[],total:3,known:1});
 render(<PersonalCollections {...props} collections={[]} editorialStarter={{id:collectionId,name:"Starter",type:"curated",item_count:389}}/>);
 expect(await screen.findByText("3 meanings")).toBeVisible();
 expect(screen.queryByText("389 meanings")).toBeNull();
 expect(readWords).toHaveBeenCalledWith({owner:"owner",language:"nl",kind:"editorial",id:collectionId,enabled:true});
});

test("duplicate import labels show the current brand without rewriting custom descriptions", async () => {
  const legacy = "2000nl".toUpperCase() + " · text";
  const labels = [
    { ...snapshot.labels[0], name: "text", description: legacy },
    { ...snapshot.labels[0], name: "text", id: crypto.randomUUID(), description: legacy + " notes" },
  ];
  request.mockResolvedValue({ ...snapshot, labels });
  render(<PersonalCollections {...props} />);
  expect(await screen.findByRole("button", { name: "text · 2000nl · text" })).toBeVisible();
  expect(screen.getByRole("button", { name: "text · " + legacy + " notes" })).toBeVisible();
  expect(labels[0].description).toBe(legacy);
  expect(request.mock.calls.filter(call => call[1])).toHaveLength(0);
});
