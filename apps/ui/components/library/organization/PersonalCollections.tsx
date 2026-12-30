"use client";
import { BackLayerScope, useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder, PendingLabel } from "@/components/practice/ui/ReadPlaceholder";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import {ReceivedGroupTree} from './ReceivedGroupTree';
import {ReceivedGroupScopes} from './ReceivedGroupScopes';
import {ActionButton} from '@/components/practice/ui/ActionButton';
import {CollectionAccessIcon} from "./CollectionAccessIcon";
import {useOwnedSharedCatalog} from "../sharing/useOwnedSharedCatalog";
import {localizedSection} from "@/lib/i18n/catalog";
import {ChoiceSelect} from "./ChoiceSelect";
import {InlineLabelCreate} from "./InlineLabelCreate";
import {formatMessage} from "@/lib/i18n/catalog";
import { localizedField } from "@/lib/i18n/catalog";

import {CollectionSortControl} from "@/components/library/organization/CollectionSortControl";
import {OverviewScroll} from "@/components/practice/ui/OverviewScroll";
import {SearchField} from "@/components/practice/ui/SearchField";
import React, { useMemo, useState } from "react";
import { FileText, Folder, Folders, LockKeyhole, Users, Share2, MoreHorizontal, Plus, Search, Tags, X, ChevronDown, ChevronRight } from "lucide-react";
import {readOwnerShareJournal,ownerShareStore} from '@/lib/collections/sharing/ownerShareJournal';
import {OwnedCollectionSharing} from '../sharing/OwnedCollectionSharing';
import {OwnedLabelSharing} from '../sharing/OwnedLabelSharing';
import {useLabelSharingCatalog} from '../sharing/useLabelSharingCatalog';
import {LabelAudienceConfirmation} from '../sharing/LabelAudienceConfirmation';
import {useCollectionComposition} from '../sharing/useCollectionComposition';
import {CollectionCompositionConfirmation} from '../sharing/CollectionCompositionConfirmation';
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import overlays from "@/components/practice/library/libraryOverlays.module.css";
import { type CollectionLabel, type CollectionLabelOperation } from "@/lib/collections/labels/model";
import { createUserList, deleteUserList, updateUserList } from "@/lib/training/listService";
import type { WordListSummary } from "@/lib/types";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { linkedVideoTrail } from "@/lib/collections/linkedCollection";
import { collectionRows, labelRows as projectLabelRows, type CollectionSort } from "@/lib/collections/labels/catalog";
import { organizationCopy } from "./copy";
import { formatUiCount } from "@/lib/uiMessages";
import { usePersonalLabels } from "./usePersonalLabels";
import {usePersonalCollectionCatalog} from './usePersonalCollectionCatalog';
import {ReceivedCollectionLabels} from './ReceivedCollectionLabels';
import {LabelAssignmentPicker} from './LabelAssignmentPicker';
import {CollectionDetailsController} from "./CollectionDetailsController";
import {useCollectionCoverage} from "@/lib/collections/useCollectionWords";
import {collectionDetailsFromSummary} from "@/lib/collections/details/summaryAdapter";
import {CollectionWordsPane, type CollectionBrowser, type CollectionWordFilter} from "./CollectionWordsPane";
import s from "./organization.module.css";

type CatalogCollection=WordListSummary&{ownership?:'owned'|'received';isShared?:boolean;accessDescription?:string;labelIds?:string[]};
export type CollectionCatalogScopeRequest={userId:string;id:string;name:string;kind:'label'|'group';request:number};
type Props = Pick<CollectionBrowser,"translationLang"|"articleActions"|"onTrainSelection"|"trainingNotice"> & {collectionIds?: Map<string,string>;initialCollection?:WordListSummary;scopeRequest?:CollectionCatalogScopeRequest;active: boolean; userId: string; language: string; locale: OnboardingLanguage; collections: WordListSummary[]; editorialStarter?: WordListSummary; onReload: () => Promise<void>; onOpen: (collection: WordListSummary, filter?: CollectionWordFilter) => void; onOpenReceived?: (collection:WordListSummary, filter?: CollectionWordFilter)=>void; onOpenLabel?: (label:{id:string;name:string}) => void};
const editorialPublisher = "Dilum Labs";

// The single pinned starter is outside the personal catalog RPC. Its raw
// list membership count can include inaccessible or linked duplicates.
function StarterCount({userId,language,active,locale,id}:Pick<Props,"userId"|"language"|"active"|"locale">&{id:string}) {
  const coverage = useCollectionCoverage({owner:userId, language, id, kind:"editorial", enabled:active});
  return coverage.status === "ready" ? <p>{formatUiCount(locale, coverage.total, organizationCopy(locale), "meaning")}</p> : null;
}

type Editor = {kind:"label"; id:string; existing?:CollectionLabel} | {kind:"collection"; existing?:WordListSummary} | {kind:"assign"; collection:WordListSummary} | {kind:"delete-label"; label:CollectionLabel} | {kind:"delete-collection"; collection:WordListSummary};

// Only the original root labels from the import service have this exact caption.
// Keep the stored description intact when the learner edits a label.
function displayLabelDescription(label: CollectionLabel, product: string) {
  if (
    label.parent_id === null &&
    ["text", "web", "video", "subtitles", "youtube"].includes(label.name) &&
    label.description === `${"2000nl".toUpperCase()} · ${label.name}`
  ) return `${product} · ${label.name}`;
  return label.description?.trim();
}

export function PersonalCollections({collectionIds, active, userId, language, locale, collections, editorialStarter, onReload, onOpen, onOpenReceived, onOpenLabel, initialCollection, scopeRequest, translationLang, articleActions, onTrainSelection, trainingNotice}: Props) {
  const t = organizationCopy(locale);
  const labels = usePersonalLabels(active,userId);
  const [scope, setScope] = useState("all");
  const [receivedScope,setReceivedScope]=useState<{userId:string;id:string;name:string}|null>(null);

  const [query, setQuery] = useState("");
  const [labelQuery, setLabelQuery] = useState("");
  const [collapsedLabels,setCollapsedLabels]=useState<Set<string>>(new Set());
  const [collapsedSections,setCollapsedSections]=useState<Set<string>>(new Set());
  const [labelSearchOpen,setLabelSearchOpen]=useState(false);
  const [detailsSelection,setDetailsSelection]=useState<{userId:string;id:string;isShared:boolean;row:CatalogCollection;retained?:boolean}|null>(() =>
    initialCollection ? {userId, id:initialCollection.id, isShared:false, row:{...initialCollection, ownership:"owned"}} : null);
  const resultsScroll = React.useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  React.useEffect(() => {
    const media = window.matchMedia("(min-width: 1001px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [sort, setSort] = useState<CollectionSort>("recent");
  const [pageSize, setPageSize] = useState(20);
  const [scopeOpen, setScopeOpen] = useState(false);
  useBackLayer(scopeOpen && labelSearchOpen, () => {
    setLabelSearchOpen(false);
    setLabelQuery("");
  });
  const [sharing,setSharing]=useState<{ownerId:string;collection:WordListSummary}|null>(null);
  const [sharingLabel,setSharingLabel]=useState<{ownerId:string;label:CollectionLabel}|null>(null);
  const groupSharingEnabled=process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED==='true';
  const sharedLabels=useLabelSharingCatalog(userId,active&&groupSharingEnabled);
  const isSharedLabel=(id:string)=>sharedLabels.data?.owned.some(row=>row.labelId===id&&row.isOpen)===true;
  const dismissedSharing=React.useRef(new Set<string>()),sharingWasActive=React.useRef(false);
  React.useEffect(()=>{
    if(process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED!=='true'||!active){sharingWasActive.current=false;return;}
    if(!sharingWasActive.current){sharingWasActive.current=true;dismissedSharing.current.clear();}
    if(sharing?.ownerId===userId)return;
    const pending=readOwnerShareJournal(ownerShareStore(),userId);
    if(pending&&'collectionId'in pending.command&&!dismissedSharing.current.has(pending.command.operationId)){
      const id=pending.command.collectionId;setSharing({ownerId:userId,collection:collections.find(row=>row.id===id)??{id,name:t.collections,type:'user'}});
    }
  },[active,userId,sharing,collections,t.collections]);
  const closeSharing=()=>{const pending=readOwnerShareJournal(ownerShareStore(),userId);if(pending&&'collectionId'in pending.command&&pending.command.collectionId===sharing?.collection.id)dismissedSharing.current.add(pending.command.operationId);setSharing(null);void catalog.refresh();};
  const [editor, setEditor] = useState<Editor | null>(null);
  const [receivedEditor,setReceivedEditor]=useState<{ownerId:string;collection:CatalogCollection}|null>(null);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [creatingLabel,setCreatingLabel]=useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveLock = React.useRef(false);
  const alive = React.useRef(true);
  React.useEffect(() => {alive.current = true; return () => {alive.current = false;};}, []);
  const [menu, setMenu] = useState<{anchor:HTMLButtonElement; label?:CollectionLabel; receivedGroup?:{id:string;name:string}; collection?:CatalogCollection; viewWords?:()=>void} | null>(null);
  const organizerRoot = React.useRef<HTMLDivElement>(null);
  const editorFocus = React.useRef<HTMLElement | null>(null);
  const wasEditing = React.useRef(false);
  React.useEffect(() => {
    if (editor||receivedEditor) {wasEditing.current = true;return;}
    if (!wasEditing.current) return;
    wasEditing.current = false;
    const opener = editorFocus.current;
    const target = opener?.isConnected && opener !== document.body ? opener : Array.from(organizerRoot.current?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(button => !button.disabled && button.getClientRects().length > 0);
    target?.focus({preventScroll:true});
  },[editor,receivedEditor]);
  React.useEffect(()=>{
    if(!scopeRequest||scopeRequest.userId!==userId)return;
    setReceivedScope(scopeRequest.kind==='group'?{userId,id:scopeRequest.id,name:scopeRequest.name}:null);
    setScope(scopeRequest.kind==='group'?`group:${scopeRequest.id}`:scopeRequest.id);
    setQuery("");setDetailsSelection(null);setDismissed(false);setPageSize(20);setScopeOpen(false);
  },[scopeRequest,userId]);
  const snapshot = labels.snapshot;
  const selectedReceived=receivedScope?.userId===userId&&scope===`group:${receivedScope.id}`?receivedScope:null;
  const chosenLabel = snapshot?.labels.find(label => label.id === scope);
  const publicationEnabled=process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true';
  const ownership = publicationEnabled && (scope === "owned" || scope === "received") ? scope : "all";
  const personalTitle = localizedSection("wordProgress")[locale].goals.personal;
  const receivedTitle = localizedSection("sharedWorkspace")[locale].received;
  const effectiveScope = scope === "all" || scope === "unlabelled" || chosenLabel || selectedReceived ? scope : "all";
  const scopeTitle = ownership === "owned" ? personalTitle : ownership === "received" ? receivedTitle :
    selectedReceived ? sharedLabels.data?.received.find(row=>row.labelId===selectedReceived.id)?.name??selectedReceived.name :
    effectiveScope === "all" ? t.all : effectiveScope === "unlabelled" ? t.unlabelled : labelRowsForScope(snapshot,locale,chosenLabel!.id);
  const ownRows = useMemo(() => collectionRows(snapshot,collections,effectiveScope,query,sort,locale),[snapshot,collections,effectiveScope,query,sort,locale]);
  const catalog=usePersonalCollectionCatalog({userId,retainOnHide:true,active:active&&publicationEnabled&&Boolean(snapshot),query:{
    query, sort, ownership, scope:selectedReceived?'group':effectiveScope==='all'?'all':effectiveScope==='unlabelled'?'unlabelled':'label',
    labelId:selectedReceived?selectedReceived.id:['all','unlabelled'].includes(effectiveScope)?null:effectiveScope,languageCode:language,limit:50,
  }});
  const deletion=useCollectionComposition(userId,editor?.kind==='delete-collection'?editor.collection.id:'',()=>{setEditor(null);setDetailsSelection(null);void onReload();void labels.refresh();void catalog.refresh();void sharedLabels.refresh();});
  const sharedAccess=useOwnedSharedCatalog({userId,active:active&&publicationEnabled,query:{query,sort,limit:100}});
  const accessCopy=localizedSection('labelSharing')[locale];
  const rows:CatalogCollection[]=publicationEnabled?catalog.collections.map(row=>({id:row.id,name:row.name,description:collections.find(collection=>collection.id===row.id)?.description,type:'user',created_at:row.createdAt,item_count:row.itemCount,ownership:row.ownership,isShared:row.isShared,accessDescription:(()=>{const access=sharedAccess.collections.find(item=>item.id===row.id);return access?access.directPublication?accessCopy.publishedSeparately:formatMessage(accessCopy.accessViaGroup,{groups:access.groups.map(group=>group.name).join(', ')}):undefined;})(),labelIds:row.labelIds})):ownRows;
  const visibleRows=publicationEnabled?rows:rows.slice(0,pageSize);
  const selectedOwnCollection=detailsSelection?.userId===userId?collections.find(row=>row.id===detailsSelection.id&&row.type==='user'&&row.ownership!=='received'):undefined;
  const visibleEditorial = ownership === "all" && effectiveScope === "all" && editorialStarter &&
    editorialStarter.name.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale))
    ? editorialStarter : null;
  // Restore only an ID that is still in the current, authorised language catalogue.
  const collectionKey = JSON.stringify([userId,language]);
  const rememberedId = collectionIds?.get(collectionKey);
  const autoChoice = wide && !detailsSelection && !dismissed
    ? visibleRows.find(row => row.id === rememberedId) ?? visibleEditorial ?? visibleRows[0] : null;
  const editorialDetails = autoChoice?.type === "curated" ? autoChoice : editorialStarter && detailsSelection?.userId === userId && detailsSelection.id === editorialStarter.id
    ? editorialStarter : null;
  const details: CatalogCollection | null = autoChoice?.type === "user" ? autoChoice :
    detailsSelection?.row.type === "curated" || detailsSelection?.userId !== userId ? null :
    rows.find(row=>row.id===detailsSelection.id) ?? (selectedOwnCollection && detailsSelection.row.ownership !== "received"
      ? {...selectedOwnCollection,ownership:"owned",isShared:detailsSelection.isShared} : detailsSelection.row);
  const detailsFocus=React.useRef<HTMLElement|null>(null);
  const setDetails = (row: CatalogCollection | null) => {
    if (row) collectionIds?.set(collectionKey, row.id);
    else collectionIds?.delete(collectionKey);
    setDismissed(!row);
    if (row) detailsFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDetailsSelection(row ? {userId,id:row.id,isShared:row.isShared===true,row} : null);
    if (!row) {
      // The catalog is hidden on phones until this commit completes.
      const button = detailsFocus.current;
      requestAnimationFrame(() => { if (button?.isConnected) button.focus({preventScroll:true}); });
    }
  };
  // Desktop previews the first row automatically. Once the reader interacts
  // with that pane it is an explicit choice, even across a phone rotation.
  const pinPreview = autoChoice ? () => setDetails(autoChoice) : undefined;
  const previewEvents = {
    onPointerDownCapture:pinPreview, onScrollCapture:pinPreview,
    onKeyDownCapture:(event: React.KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") pinPreview?.();
    },
  };
  const retained = detailsSelection?.retained === true;
  const hasOpenDetails = !retained && Boolean(details || editorialDetails);
  const closeForHistory = () => {
    // Forward can revisit several levels. Keep the hidden pane's filter,
    // scroll and article callbacks alive until a different selection wins.
    setDetailsSelection(current => current && {...current, retained:true});
    const button = detailsFocus.current;
    requestAnimationFrame(() => { if (button?.isConnected) button.focus({preventScroll:true}); });
  };
  const currentCatalog = React.useRef({userId,language,scope,rows:visibleRows,visibleEditorial});
  currentCatalog.current = {userId,language,scope,rows:visibleRows,visibleEditorial};
  useBackLayer(active && Boolean(detailsSelection) && hasOpenDetails, closeForHistory, -2, () => {
    const next = currentCatalog.current;
    if (next.userId !== userId || next.language !== language || next.scope !== scope || !detailsSelection) return;
    const row = next.visibleEditorial?.id === detailsSelection.id ? next.visibleEditorial : next.rows.find(item=>item.id===detailsSelection.id);
    if (row) setDetails(row);
  });
  React.useEffect(() => {
    if (!active || !hasOpenDetails || editor || receivedEditor || menu) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('dialog[open],[role="menu"]')) {
        setDetailsSelection(null);
        setDismissed(true);
        detailsFocus.current?.focus({preventScroll:true});
      }
    };
    window.addEventListener("keydown",key);
    return () => window.removeEventListener("keydown",key);
  }, [active,hasOpenDetails,editor,receivedEditor,menu]);
  const labelsById = useMemo(() => new Map(snapshot?.labels.map(label => [label.id,label])),[snapshot]);
  const assignmentIds = useMemo(() => {
    const ids = new Map<string,string[]>();
    for (const row of snapshot?.assignments ?? []) {
      const list = ids.get(row.collection_id) ?? [];
      list.push(row.label_id);
      ids.set(row.collection_id,list);
    }
    return ids;
  },[snapshot]);
  const assignedIds = (collection:CatalogCollection) => collection.labelIds ?? assignmentIds.get(collection.id) ?? [];
  const assignedLabels = (collection:CatalogCollection) => assignedIds(collection)
    .map(id => labelsById.get(id)).filter((label): label is CollectionLabel => Boolean(label));
  const browser = (collection: CatalogCollection): CollectionBrowser => ({
    userId, language:initialCollection?.id === collection.id
      ? initialCollection.primary_language_code || initialCollection.language_code || language : language,
    linkedSource:initialCollection?.id === collection.id ? linkedVideoTrail(assignedLabels(collection))?.source : undefined,
    active:active && !retained, collection, translationLang, articleActions, onTrainSelection, trainingNotice,
    onMore: collection.type === "user" ? (anchor, row, viewWords) => setMenu({anchor,collection:row,viewWords}) : undefined,
    onViewWords: (row, filter) => {
      const open = row.ownership === "received" ? onOpenReceived : onOpen;
      if (filter) open?.(row,filter);
      else open?.(row);
    },
  });
  const labelRows = useMemo(() => projectLabelRows(snapshot,locale),[snapshot,locale]);
  const labelNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const {label} of labelRows) counts.set(label.name, (counts.get(label.name) ?? 0) + 1);
    return counts;
  }, [labelRows]);
  const filteredLabels = labelRows.filter(({label,path})=>labelQuery.trim()?path.toLocaleLowerCase(locale).includes(labelQuery.trim().toLocaleLowerCase(locale)):(()=>{let parent=label.parent_id;while(parent){if(collapsedLabels.has(parent))return false;parent=snapshot?.labels.find(row=>row.id===parent)?.parent_id??null;}return true;})());
  const toggleCollapsed=(setter:React.Dispatch<React.SetStateAction<Set<string>>>,id:string)=>setter(value=>{const next=new Set(value);if(next.has(id))next.delete(id);else next.add(id);return next;});
  const childLabels=labelRows.filter(({label})=>label.parent_id===effectiveScope);
  const belongsTo=(collection:CatalogCollection,id:string)=>assignedIds(collection).some(labelId=>{let next:string|null=labelId;while(next){if(next===id)return true;next=snapshot?.labels.find(row=>row.id===next)?.parent_id??null;}return false;});
  const sections=childLabels.length?childLabels.map(({label})=>({id:label.id,name:label.name,rows:visibleRows.filter(collection=>childLabels.find(child=>belongsTo(collection,child.label.id))?.label.id===label.id)})):[];
  const ungroupedRows=childLabels.length?visibleRows.filter(collection=>!childLabels.some(child=>belongsTo(collection,child.label.id))):visibleRows;
  const renderCollection=(collection:CatalogCollection)=>{
    const assigned = assignedLabels(collection);
    const video = collection.ownership === "received" ? undefined : linkedVideoTrail(assigned);
    const names = video?.preview ?? assigned.map(label => label.name);
    const open=()=>collection.ownership==='received'?onOpenReceived?.(collection):onOpen(collection);
    return <PersonalCollectionRow key={collection.id} selected={!retained && collection.id === details?.id} collection={collection} names={names} locale={locale} onOpen={open} onDetails={()=>setDetails(collection)} onMore={event=>setMenu({anchor:event.currentTarget,collection})}/>;
  };
  const changeScope = (id:string) => {setDetailsSelection(null);setDismissed(false);setScope(id);setPageSize(20);setScopeOpen(false);};
  const begin = (next:Editor) => {
    editorFocus.current = menu?.anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setMenu(null); setScopeOpen(false);setSaveError(null);
    setName(next.kind === "label" ? next.existing?.name ?? "" : next.kind === "collection" ? next.existing?.name ?? "" : "");
    setParent(next.kind === "label" ? next.existing ? next.existing.parent_id ?? "" : chosenLabel?.id ?? "" : "");
    setSelected(next.kind === "assign" ? snapshot?.assignments.filter(item=>item.collection_id===next.collection.id).map(item=>item.label_id) ?? [] : []);
    setEditor(next);
  };
  const closeEditor = () => {if (!saveLock.current&&!creatingLabel) setEditor(null);};
  const submit = async (event:React.FormEvent) => {
    event.preventDefault(); if (!editor || saveLock.current||creatingLabel) return;
    saveLock.current = true;setSaving(true);setSaveError(null);
    try {
      let operation:CollectionLabelOperation | null = null;
      if (editor.kind === "label") operation = editor.existing ? {type:"update",id:editor.id,name:name.trim(),parent_id:parent || null} : {type:"create",id:editor.id,name:name.trim(),parent_id:parent || null};
      if (editor.kind === "assign") operation = {type:"set-collection-labels",collection_id:editor.collection.id,label_ids:selected};
      if (editor.kind === "delete-label") operation = {type:"delete",id:editor.label.id};
      if (operation) { if (!await labels.mutate(operation)) return; }
      else {
        if (editor.kind === "collection") {
          const result = editor.existing ? await updateUserList({userId,listId:editor.existing.id,name:name.trim()}) : await createUserList({userId,name:name.trim(),language_code:language});
          if (!result) {if(alive.current) setSaveError("uncertain");return;}
        } else if (editor.kind === "delete-collection") {
          if(groupSharingEnabled){await deletion.save({action:'delete'});return;}
          const result = await deleteUserList(editor.collection.id);
          if (result.error) {if(alive.current) setSaveError("failed");return;}
        }
        await onReload();
        await labels.refresh();
      }
      if(publicationEnabled)await catalog.refresh();
      if(alive.current) {setEditor(null);if(editor.kind === "collection" && !editor.existing) changeScope("all");}
    } catch {if(alive.current) setSaveError("uncertain");}
    finally {saveLock.current = false;if(alive.current) setSaving(false);}
  };
  const message = (code:string) => code === "conflict" ? t.conflict : code === "uncertain" ? t.uncertain : code === "unavailable" ? t.unavailable : ["failed","invalid","missing"].includes(code) ? t.failed : t.error;
  const scopePicker = <div className={s.labelPanel}>
    <header><h2>{t.labels}</h2><div className={s.headerActions}><button type="button" aria-label={t.searchLabels} aria-expanded={labelSearchOpen} onClick={()=>{setLabelSearchOpen(value=>!value);setLabelQuery("");}}><Search size={18}/></button><button type="button" aria-label={t.newLabel} onClick={()=>begin({kind:"label",id:crypto.randomUUID()})}><Plus size={18}/></button></div></header>
    {labelSearchOpen&&<SearchField className={s.labelSearch}><input autoFocus aria-label={t.searchLabels} placeholder={t.searchLabels} value={labelQuery} onChange={event=>setLabelQuery(event.target.value)}/></SearchField>}
    <div className={s.labelList}>
      <button type="button" aria-pressed={ownership === "all" && effectiveScope === "all"} onClick={()=>changeScope("all")}><Folders size={18}/><span>{t.all}</span></button>
      {publicationEnabled && <>
        <button type="button" aria-pressed={ownership === "owned"} onClick={()=>changeScope("owned")}><LockKeyhole size={18}/><span>{personalTitle}</span></button>
        <button type="button" aria-pressed={ownership === "received"} onClick={()=>changeScope("received")}><Users size={18}/><span>{receivedTitle}</span></button>
      </>}
      <button type="button" aria-pressed={effectiveScope === "unlabelled"} onClick={()=>changeScope("unlabelled")}><FileText size={18}/><span>{t.unlabelled}</span></button>
      {filteredLabels.map(({label,depth,path,parents}) => {
        const description = (labelNameCounts.get(label.name) ?? 0) > 1 ? displayLabelDescription(label, localizedField("appMetadata", "title")[locale]) : "";
        const optionName = description ? label.name + " · " + description : label.name;
        return <div className={s.labelRow} key={label.id} style={{paddingInlineStart:Math.min(depth,4)*12}}>
          {snapshot?.labels.some(row=>row.parent_id===label.id)?<button className={s.treeDisclosure} type="button" aria-label={optionName} aria-expanded={!collapsedLabels.has(label.id)} onClick={()=>toggleCollapsed(setCollapsedLabels,label.id)}>{collapsedLabels.has(label.id)?<ChevronRight size={14} className="rtl:-scale-x-100"/>:<ChevronDown size={14}/>}</button>:<span className={s.treeSpacer} aria-hidden="true"/>}
          <button type="button" aria-label={optionName} aria-pressed={effectiveScope === label.id} title={description ? path + " · " + description : path} onClick={()=>changeScope(label.id)}>
            <CollectionAccessIcon kind="label" shared={isSharedLabel(label.id)} label={isSharedLabel(label.id)?t.shared:t.labels}/>
            <span className={s.scopeLabelCopy}>
              <span>{label.name}{labelQuery.trim() && parents ? ` · ${parents}` : ""}</span>
              {description && <small>{description}</small>}
            </span>
          </button>
          <button type="button" aria-label={`${t.more}: ${optionName}`} onClick={event=>setMenu({anchor:event.currentTarget,label})}><MoreHorizontal size={16} strokeWidth={1.5}/></button>
        </div>;
      })}
      {groupSharingEnabled&&publicationEnabled&&<ReceivedGroupScopes locale={locale} groups={sharedLabels.data?.received??[]} query={labelQuery} selectedId={selectedReceived?.id??null} onMenu={onOpenLabel ? (anchor,group)=>setMenu({anchor,receivedGroup:{id:group.labelId,name:group.name}}) : undefined} onSelect={group=>{setReceivedScope({userId,id:group.labelId,name:group.name});changeScope(`group:${group.labelId}`);}}/>}
      {!labelRows.length && !sharedLabels.data?.received.length && <p className={s.muted}>{t.noLabels}</p>}
    </div>
  </div>;
  if (!active && !snapshot) return null;
  if (!snapshot && !labels.error) return <DelayedReadNotice><div className={s.state}><ReadPlaceholder label={t.loading}/></div></DelayedReadNotice>;
  if (!snapshot) return <div className={s.state} role={labels.error ? "alert" : "status"}>{labels.error ? message(labels.error) : t.loading}{labels.error && <button onClick={()=>void labels.refresh()}>{t.retry}</button>}</div>;
  return <div ref={organizerRoot} className={`${s.organizer} ${hasOpenDetails?s.withDetails:""}`} data-testid="personal-collections">
    <aside className={s.sidebar}>{scopePicker}</aside>
    <section className={s.catalog} aria-label={t.collections}>
      <header className={s.catalogHeader}><button type="button" className={s.mobileScope} onClick={()=>setScopeOpen(true)}><Folder size={18}/><span>{scopeTitle}</span><ChevronDown size={16}/></button><h2>{scopeTitle}</h2>{!selectedReceived&&ownership!=="received"&&<button type="button" aria-label={t.newCollection} onClick={()=>begin({kind:"collection"})}><Plus size={18}/><span>{t.newCollection}</span></button>}</header>
      <div className={s.filters}><SearchField><input aria-label={t.search} placeholder={t.search} maxLength={200} value={query} onChange={event=>{setQuery(Array.from(event.target.value).slice(0,100).join(''));setPageSize(20);}}/></SearchField><CollectionSortControl locale={locale} value={sort} onChange={value=>{setSort(value);setPageSize(20);}}/></div>
      {labels.error && !editor && <p role="alert">{message(labels.error)} <button onClick={()=>void labels.refresh()} disabled={labels.busy}>{t.retry}</button></p>}
      {groupSharingEnabled&&sharedLabels.status==='error'&&<p role="alert">{t.sharingStatusError} <button onClick={()=>void sharedLabels.refresh()}>{t.retry}</button></p>}
      {groupSharingEnabled&&labels.audience?.hasPending&&labels.audience.state.status==='idle'&&<button onClick={labels.audience.resume}>{localizedField('collectionSharing','check')[locale]}</button>}
      {publicationEnabled&&catalog.status==='error'&&<p role="alert">{t.unavailable} <button onClick={()=>void catalog.refresh()}>{t.retry}</button></p>}
      <OverviewScroll scrollRef={resultsScroll} label={scopeTitle} hero={null}>
      <div className={s.results} aria-busy={labels.loading||publicationEnabled&&catalog.status==='loading'}>
        {!visibleEditorial && !rows.length && (publicationEnabled && catalog.status === "loading"
          ? active && <DelayedReadNotice><ReadPlaceholder label={t.loading}/></DelayedReadNotice>
          : (!publicationEnabled || catalog.status === "ready") && <p className={s.state}>{query.trim() || effectiveScope !== "all" || ownership !== "all" ? t.noResults : t.empty}</p>)}
        {visibleEditorial && <article className={s.collection} data-selected={!retained && visibleEditorial.id === editorialDetails?.id}>
          <CollectionAccessIcon label={t.collections} />
          <div className={s.collectionCopy}>
            <button type="button" className={`${s.collectionName} ${s.editorialName}`} aria-pressed={!retained && visibleEditorial.id === editorialDetails?.id} onClick={() => setDetails(visibleEditorial)}>
              <span className={s.editorialTitle}>{visibleEditorial.name}</span>
              <span className={s.editorialByline}> · {formatMessage(t.byPublisher, {publisher: editorialPublisher})}</span>
            </button>
            <StarterCount id={visibleEditorial.id} userId={userId} language={language} locale={locale} active={active}/>
          </div>
        </article>}
        {sections.map(section=><section key={section.id} className={s.collectionSection}><button className={s.sectionHeading} type="button" aria-expanded={!collapsedSections.has(section.id)} onClick={()=>toggleCollapsed(setCollapsedSections,section.id)}>{collapsedSections.has(section.id)?<ChevronRight size={16} className="rtl:-scale-x-100"/>:<ChevronDown size={16}/>}<Folder size={18}/><span>{section.name}</span></button>{!collapsedSections.has(section.id)&&section.rows.map(renderCollection)}</section>)}
        {selectedReceived&&catalog.groupTree
          ? <ReceivedGroupTree key={`${userId}:${selectedReceived.id}`} tree={catalog.groupTree} rootId={selectedReceived.id} rows={visibleRows} locale={locale} renderCollection={renderCollection}/>
          : ungroupedRows.map(renderCollection)}
        {publicationEnabled?catalog.nextCursor&&<button className={s.loadMore} disabled={catalog.loadingMore} onClick={()=>void catalog.loadMore()}><PendingLabel pending={catalog.loadingMore}>{t.moreResults}</PendingLabel></button>:rows.length>pageSize&&<button className={s.loadMore} onClick={()=>setPageSize(value=>value+20)}>{t.moreResults} · {Math.min(pageSize,rows.length)} / {rows.length}</button>}
      </div>
      </OverviewScroll>
    </section>
    <BackLayerScope enabled={!retained}>
    {editorialDetails && <aside {...previewEvents} hidden={retained} className={s.detailsPane} aria-label={t.collections}>
      <CollectionWordsPane key={editorialDetails.id} browser={browser(editorialDetails)} panel={{
        details:collectionDetailsFromSummary(editorialDetails, {canEditLabels:false}),
        publisher:editorialPublisher, labelNames:[], locale, isShared:false,
        onClose:() => setDetails(null), onOpen:() => onOpen(editorialDetails),
      }}/>
    </aside>}
    {details && <aside {...previewEvents} hidden={retained} className={s.detailsPane} aria-label={t.collections}>
      <CollectionDetailsController active={active && !retained} key={`${userId}:${language}:${details.id}`}
        userId={userId} id={details.id} itemCount={details.item_count??null}
        renderPanel={panel => <CollectionWordsPane browser={browser(details)} panel={panel}/>}
        canEditLabels={details.ownership==='owned'||details.ownership==='received'||!publicationEnabled}
        onUnavailable={()=>{
          setReceivedEditor(null);
          setEditor(current=>current?.kind==='assign'&&current.collection.id===details.id?null:current);
        }}
        onChanged={()=>{void onReload();void catalog.refresh();}}
        labelNames={(details.labelIds ?? snapshot.assignments.filter(item=>item.collection_id===details.id).map(item=>item.label_id))
          .map(id=>labelRows.find(row=>row.label.id===id)?.path).filter((name):name is string=>Boolean(name))}
        locale={locale} isShared={details.isShared===true} onClose={()=>setDetails(null)}
        onLabels={name=>{
          const collection={...details,name};
          if(details.ownership==='received') setReceivedEditor({ownerId:userId,collection});
          else begin({kind:"assign",collection});
        }}
        onOpen={name=>browser(details).onViewWords({...details,name})}/>
    </aside>}
    </BackLayerScope>
    {scopeOpen && <DialogSurface className={overlays.dialog} aria-label={t.chooseScope} onDismiss={()=>setScopeOpen(false)}><div className={s.scopeDialog}><button className={s.dismiss} aria-label={t.close} onClick={()=>setScopeOpen(false)}><X size={20}/></button>{scopePicker}</div></DialogSurface>}
    {menu && <ActionMenu anchor={menu.anchor} title={t.more} language={locale} onClose={()=>setMenu(null)} items={menu.receivedGroup ? [{id:"open",label:t.open,onSelect:()=>{
      setMenu(null);
      setScopeOpen(false);
      onOpenLabel?.(menu.receivedGroup!);
    }}] : menu.label ? [
      ...(onOpenLabel ? [{id:"open",label:t.open,onSelect:()=>{
        setMenu(null);
        setScopeOpen(false);
        onOpenLabel(menu.label!);
      }}] : []),
      ...(groupSharingEnabled?[{id:'share',label:localizedField('personalCollections','share')[locale],icon:<Share2 size={16}/>,onSelect:()=>{menu.anchor.focus({preventScroll:true});setSharingLabel({ownerId:userId,label:menu.label!});setMenu(null);}}]:[]),
      {id:"edit",label:t.editLabel,onSelect:()=>begin({kind:"label",id:menu.label!.id,existing:menu.label})},
      {id:"child",label:t.newLabel,onSelect:()=>{begin({kind:"label",id:crypto.randomUUID()});setParent(menu.label!.id);}},
      {id:"delete",label:t.remove,onSelect:()=>begin({kind:"delete-label",label:menu.label!})},
    ] : menu.collection?.ownership==='received'?[
      {id:'open',label:t.open,onSelect:()=>{if(menu.viewWords)menu.viewWords();else onOpenReceived?.(menu.collection!);setMenu(null);}},
      {id:'labels',label:t.assign,icon:<Tags size={16}/>,onSelect:()=>{editorFocus.current=menu.anchor;setReceivedEditor({ownerId:userId,collection:menu.collection!});setMenu(null);}},
    ] : menu.collection ? ownedCollectionMenuItems({locale,sharingEnabled:process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true',
      onOpen:()=>{if(menu.viewWords)menu.viewWords();else onOpen(menu.collection!);setMenu(null);},onLabels:()=>begin({kind:"assign",collection:menu.collection!}),
      onShare:()=>{menu.anchor.focus({preventScroll:true});setSharing({ownerId:userId,collection:menu.collection!});setMenu(null);},
      onRename:()=>begin({kind:"collection",existing:menu.collection}),onDelete:()=>begin({kind:"delete-collection",collection:menu.collection!})}) : []}/>}
    {sharing?.ownerId===userId&&<OwnedCollectionSharing key={`${userId}:${sharing.collection.id}`} userId={userId} collectionId={sharing.collection.id} name={sharing.collection.name} locale={locale} onClose={closeSharing}/>}
    {sharingLabel?.ownerId===userId&&groupSharingEnabled&&<OwnedLabelSharing key={`${userId}:${sharingLabel.label.id}`} userId={userId} labelId={sharingLabel.label.id} name={sharingLabel.label.name} collections={collections} locale={locale} onClose={()=>{setSharingLabel(null);void sharedLabels.refresh();void catalog.refresh();}}/>}
    {receivedEditor?.ownerId===userId&&<ReceivedCollectionLabels key={`${userId}:${receivedEditor.collection.id}`} userId={userId} collectionId={receivedEditor.collection.id} name={receivedEditor.collection.name} locale={locale} onClose={()=>setReceivedEditor(null)} onSaved={()=>{setReceivedEditor(null);void catalog.refresh();void labels.refresh();}}/>}
    {editor && <DialogSurface className={overlays.dialog} aria-labelledby="organization-dialog-title" onDismiss={closeEditor}>
      <form className={s.editor} onSubmit={submit}>
        <header><h2 id="organization-dialog-title">{editor.kind === "label" ? editor.existing ? t.editLabel : t.newLabel : editor.kind === "collection" ? editor.existing ? t.editCollection : t.newCollection : editor.kind === "assign" ? formatMessage(t.labelsFor,{name:editor.collection.name}) : t.remove}</h2><button type="button" disabled={saving||creatingLabel} aria-label={t.close} onClick={closeEditor}><X size={20}/></button></header>
        {(editor.kind === "label" || editor.kind === "collection") && <label>{t.name}<input required autoFocus maxLength={100} value={name} onChange={event=>setName(event.target.value)} disabled={saving}/></label>}
        {editor.kind === "label" && <ChoiceSelect label={t.parent} value={parent} onChange={setParent} disabled={saving} locale={locale} options={[{id:"",label:t.noParent},...labelRows.filter(({label})=>label.id!==editor.id).map(({label,path})=>({id:label.id,label:path}))]}/>}
        {editor.kind === "assign" && <><LabelAssignmentPicker createAction={<InlineLabelCreate scope={editor.collection.id} userId={userId} snapshot={snapshot} locale={locale} disabled={saving} onBusyChange={setCreatingLabel} onCreated={(_next,id)=>{labels.adoptSnapshot(_next);setSelected(value=>[...value,id]);}}/>} name={editor.collection.name} snapshot={snapshot} selected={selected} disabled={saving} locale={locale} onToggle={id=>setSelected(value=>value.includes(id)?value.filter(item=>item!==id):[...value,id])}/></>}
        {(editor.kind === "delete-label" || editor.kind === "delete-collection") && <><p>{editor.kind === "delete-label" ? editor.label.name : editor.collection.name}</p><p>{editor.kind === "delete-label" ? t.deleteLabel : t.deleteCollection}</p></>}
        {(saveError || labels.error) && <p role="alert">{message(saveError ?? labels.error!)}{saveError === "uncertain" && <button type="button" onClick={()=>{void onReload();void labels.refresh();}}>{t.retry}</button>}</p>}
        {groupSharingEnabled&&editor.kind==='delete-collection'&&deletion.state.status==='failed'&&<p role="alert">{deletion.state.error==='collection_audience_changed'?t.conflict:t.failed}</p>}
        {editor.kind.startsWith('delete')?<footer><button type="button" disabled={saving||creatingLabel} onClick={closeEditor}>{t.cancel}</button><button type="submit" disabled={saving || creatingLabel || saveError === "uncertain" || ((editor.kind === "label" || editor.kind === "collection") && !name.trim())}><PendingLabel pending={saving}>{editor.kind.startsWith("delete") ? t.remove : t.save}</PendingLabel></button></footer>:<footer><ActionButton type="button" disabled={saving||creatingLabel} onClick={closeEditor}>{t.cancel}</ActionButton><ActionButton variant="primary" type="submit" disabled={saving || creatingLabel || saveError === "uncertain" || ((editor.kind === "label" || editor.kind === "collection") && !name.trim())}><PendingLabel pending={saving}>{editor.kind.startsWith("delete") ? t.remove : t.save}</PendingLabel></ActionButton></footer>}
      </form>
    </DialogSurface>}
    {groupSharingEnabled&&editor?.kind==='delete-collection'&&<CollectionCompositionConfirmation controller={deletion} collectionName={editor.collection.name} locale={locale}/>}
    {groupSharingEnabled&&labels.audience&&['awaiting','confirming','uncertain','checking'].includes(labels.audience.state.status)&&<LabelAudienceConfirmation controller={labels.audience} collections={collections} locale={locale} onConfirm={()=>{void labels.audience.confirm().then(saved=>{if(saved){setEditor(null);void catalog.refresh();void sharedLabels.refresh();}});}} onCheck={()=>{void labels.audience.check().then(saved=>{if(saved){setEditor(null);void catalog.refresh();void sharedLabels.refresh();}});}}/>}
  </div>;
}

/** Shared collection row: the catalog and guided preview use identical controls. */
export function PersonalCollectionRow({collection,names=[],locale,onOpen,onDetails,onMore,selected}:{collection:CatalogCollection;selected?:boolean;names?:string[];locale:OnboardingLanguage;onOpen:()=>void;onDetails?:()=>void;onMore:React.MouseEventHandler<HTMLButtonElement>}) {
 const t=organizationCopy(locale);
 return <article className={s.collection} data-selected={selected}>
  <CollectionAccessIcon shared={collection.isShared} received={collection.ownership==='received'} label={collection.ownership==='received'?t.received:collection.accessDescription??(collection.isShared?t.sharedByYou:t.private)}/><div className={s.collectionCopy}><button className={s.collectionName} aria-pressed={selected} onClick={onDetails??onOpen}>{collection.name}</button><p>{[
    collection.item_count != null && formatUiCount(locale,collection.item_count,t,"meaning"),
    collection.ownership==='received' && t.received, names.join(" / "),
  ].filter(Boolean).join(" · ")}</p></div>
  <button data-onboarding="own-collection-menu" aria-label={`${t.more}: ${collection.name}`} onClick={onMore}><MoreHorizontal size={16} strokeWidth={1.5}/></button>
 </article>;
}

export function ownedCollectionMenuItems(p:{locale:OnboardingLanguage;sharingEnabled:boolean;onOpen:()=>void;onLabels:()=>void;onShare:()=>void;onRename:()=>void;onDelete:()=>void}) {
 const t=organizationCopy(p.locale);
 return [{id:"open",label:t.open,onSelect:p.onOpen},{id:"labels",label:t.assign,icon:<Tags size={16}/>,onSelect:p.onLabels},
 ...(p.sharingEnabled?[{id:"share",label:localizedField("personalCollections", "share")[p.locale],icon:<Share2 size={16}/>,onSelect:p.onShare}]:[]),
 {id:"rename",label:t.rename,onSelect:p.onRename},{id:"delete",label:t.remove,onSelect:p.onDelete}];
}

function labelRowsForScope(snapshot:import("@/lib/collections/labels/model").CollectionLabelsSnapshot|null,locale:string,id:string){return projectLabelRows(snapshot,locale).find(row=>row.label.id===id)?.path??"";}
