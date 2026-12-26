"use client";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import {useLanguageSourceKeys} from "@/lib/collections/useLanguageSourceKeys";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import {BrowseCollectionSources} from '@/components/library/sharing/BrowseCollectionSources';
import {useCollectionSelectionScope} from '@/components/library/sharing/CollectionSelectionContext';
import type {PersonalCollection} from '@/lib/collections/sharing/personalCatalogContract';

import React, { useEffect, useState } from "react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getUiMessages, formatUiMessage } from "@/lib/uiMessages";
import type { CollectionProgressFilter } from "@/lib/vocabulary/selection";
import type { LibraryEntryFilters } from "@/lib/platform/librarySearchScope";
import { readDictionaryCategoryCounts, readDictionaryCategory, type DictionarySearchCategory } from "@/lib/platform/dictionaryCategorySearch";
import { readPlatformV2LibraryCounts } from "@/lib/platform/platformV2LibraryClient";
import { useAccountMaterial } from "../material/AccountMaterialProvider";
import { useLibraryMaterialSelection } from "../material/useLibraryMaterialSelection";
import { LibraryFilters, type LibraryFilterDraft } from "./LibraryFilters";
import type { WordListSummary } from "@/lib/types";
import {formatLibraryCounts} from "@/lib/platform/libraryCountLabel";
import f from "./libraryFilters.module.css";
import {useLabelSharingCatalog} from '@/components/library/sharing/useLabelSharingCatalog';
import { usePersonalLabels } from "@/components/library/organization/usePersonalLabels";
import { labelRows } from "@/lib/collections/labels/catalog";
import { organizationCopy } from "@/components/library/organization/copy";

type Preview = {
  key: string;
  status: "loading" | "ready" | "error";
  total?: number;
  meanings?: number;
  hasMore?: boolean;
};
type PreviewScope = {
  category?: DictionarySearchCategory;
  query: string;
  languageCode: string;
  dictionaryId: string | null;
  filters: LibraryEntryFilters;
  available: boolean;
  userId?: string;
  revision?: number;
  labelId?: string;
  labelsRevision?: number;
  groupCollectionCount?: number;
  collectionId?: string;
  collectionType?: "user" | "curated";
  projection?: CollectionProgressFilter;
};

/** Draft previews read account material; only Apply changes the main search. */
export function AccountLibraryFilters({ value, query, locale, collection, collections = [], collectionProgress, collectionContains, onClose, onApply, category }: {
  collectionProgress?: CollectionProgressFilter["progress"];
  collectionContains?: string;
  collection?: WordListSummary | null;
  collections?: WordListSummary[];
  value: LibraryFilterDraft;
  query: string;
  category?: DictionarySearchCategory;
  locale: OnboardingLanguage;
  onClose: () => void;
  onApply: (draft: LibraryFilterDraft) => void;
}) {
  const account = useAccountMaterial();
  const selectionScope=useCollectionSelectionScope();
  const [catalogChoice,setCatalogChoice]=useState<{userId:string;language:string;row:PersonalCollection}|null>(null);
  const [draft, setDraft] = useState(value);
  const labelsEnabled = process.env.NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED === "true";
  const labels = usePersonalLabels(labelsEnabled && Boolean(account?.userId), account?.userId ?? "");
  const sharedLabelsEnabled=process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED==='true';
  const sharedLabels=useLabelSharingCatalog(account?.userId??"",sharedLabelsEnabled&&Boolean(account?.userId));
  const sourceKeys = useLanguageSourceKeys(account?.userId ?? "", draft.languageCode, Boolean(account?.userId), "library");
  const labelOptions = [
    ...(labelsEnabled?labelRows(labels.snapshot, locale).map(({label,path}) => ({id:label.id,label:path})):[]),
    ...(sharedLabels.data?.received ?? []).map(group=>({id:group.labelId,label:group.name,received:true})),
  ].filter(option => !account?.userId || sourceKeys.keys?.has("label:" + option.id));
  const selectedLabel = labels.snapshot?.labels.find(label => label.id === draft.labelId);
  const selectedGroup=sharedLabels.data?.received.find(group=>group.labelId===draft.labelId);
  const labelCopy = organizationCopy(locale);
  const material = useLibraryMaterialSelection(true, draft.languageCode, locale);
  const copy = getUiMessages(locale).library;
  const materialCopy = getUiMessages(locale).materialPreferences;
  const freshChoice=catalogChoice&&catalogChoice.userId===account?.userId&&catalogChoice.language===draft.languageCode&&catalogChoice.row.id===draft.collectionId?catalogChoice.row:null;
  const selectedCollection = freshChoice?{id:freshChoice.id,name:freshChoice.name,type:'user' as const}:draft.collectionId ? collections.find(item=>item.id===draft.collectionId) : collection;
  const ready = draft.labelId ? Boolean(selectedGroup || (selectedLabel && !labels.error && !labels.loading)) : draft.applyListFilter ? Boolean(selectedCollection) : Boolean(
    material?.status === "ready" && material.currentLanguageAllowed &&
    (!draft.dictionaryId || material.dictionaries.some(source => source.id === draft.dictionaryId)),
  );
  // Canonical identity also invalidates previews when account material changes.
  const scope: PreviewScope = {
    category,
    query: query.trim(),
    languageCode: draft.languageCode,
    dictionaryId: draft.dictionaryId,
    filters: { parts: [...draft.parts].sort(), article: draft.article, vocabulary:draft.vocabulary, sort:draft.sort },
    available: ready,
    userId: account?.userId,
    revision: account?.snapshot?.revision,
    ...(draft.labelId ? {labelId:draft.labelId, labelsRevision:labels.snapshot?.revision,groupCollectionCount:selectedGroup?.collectionCount} : {}),
    ...(draft.applyListFilter && selectedCollection ? {collectionId:selectedCollection.id,collectionType:selectedCollection.type} : {}),
    ...(draft.applyListFilter && collectionProgress && selectedCollection?.id === value.collectionId &&
      draft.languageCode === value.languageCode ? {projection:{progress:collectionProgress,contains:collectionContains}} : {}),
  };
  const key = JSON.stringify(scope);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<Preview>({ key: "", status: "loading" });

  useEffect(() => {
    const request: PreviewScope = JSON.parse(key);
    if (!request.available) return;
    const controller = new AbortController();
    setPreview({ key, status: "loading" });
    const timer = window.setTimeout(() => {
      void (async () => {
        if (request.category && request.query) {
          const searchScope = {query:request.query,languageCode:request.languageCode,dictionaryId:request.dictionaryId,
            userId:request.userId,filters:request.filters,signal:controller.signal,
            material:request.labelId ? {kind:"label" as const,id:request.labelId} : request.collectionId && request.collectionType
              ? {kind:"collection" as const,id:request.collectionId,collectionType:request.collectionType,...request.projection} : undefined};
          if (request.category === "headwords" || request.category === "alphabetical") {
            const counts=await readDictionaryCategoryCounts(searchScope,request.category);
            return {total:counts.totalGroups,meanings:counts.totalMeanings,hasMore:false};
          }
          const page = await readDictionaryCategory(searchScope,request.category,()=>{});
          return {total:page.items.length,meanings:undefined,hasMore:page.page.hasMore};
        }
        const counts = await readPlatformV2LibraryCounts({
        query: request.query,
        cardTypeId: "word-to-definition",
        contentLanguageCode: request.languageCode,
        translationTargetLanguageCode: null,
        signal: controller.signal,
        libraryScope: {
          dictionaryIds: request.labelId || request.collectionId ? null : request.dictionaryId ? [request.dictionaryId] : null,
          ...(request.labelId ? {material:{kind:"label" as const,id:request.labelId}} : request.collectionId && request.collectionType ? { material: {
            kind: "collection" as const, id: request.collectionId, collectionType: request.collectionType, ...request.projection,
          }} : {}),
          filters: request.filters,
        },
        });
        return {total:counts.totalGroups,meanings:counts.totalMeanings,hasMore:false};
      })().then(({total,meanings,hasMore}) => {
        if (!controller.signal.aborted) setPreview({key,status:"ready",total,meanings,hasMore});
      }).catch(() => {
        if (!controller.signal.aborted) setPreview({ key, status: "error" });
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, attempt]);

  const status = preview.key === key ? preview.status : "loading";
  const sourceNotice = material?.status !== "ready" ? (
    <p className={f.help} role={material?.status === "error" ? "alert" : undefined}>
      {material?.status === "error" ? materialCopy.catalogError : <DelayedReadNotice><ReadPlaceholder label={materialCopy.loading} inline/></DelayedReadNotice>}
      {material?.status === "error" && (
        <button type="button" className={f.reset} onClick={() => material.reload()}>
          {materialCopy.retry}
        </button>
      )}
    </p>
  ) : null;

  let countContent: React.ReactNode = null;
  if (!ready) {
    if (material?.status === "error") countContent = materialCopy.catalogError;
    else if (material?.status === "ready") {
      countContent = material.currentLanguageAllowed ? copy.noSources : copy.noLanguages;
    }
  } else if (status === "ready") {
    countContent = category && category !== "headwords" && category !== "alphabetical"
      ? formatUiMessage(getUiMessages(locale).librarySearch.foundCount,{count:new Intl.NumberFormat(locale).format(preview.total!) + (preview.hasMore ? "+" : "")})
      : formatLibraryCounts(locale,preview.total!,preview.meanings);
  } else if (status === "error") {
    countContent = <>
      {copy.searchError}{" "}
      <button type="button" className={f.reset} onClick={() => setAttempt(current => current + 1)}>
        {copy.retry}
      </button>
    </>;
  }

  return <LibraryFilters
    value={value}
    collectionLabel={collection ? collection.name : undefined}
    renderSources={process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true'&&account?.userId?props=><BrowseCollectionSources {...props} userId={account.userId!} language={draft.languageCode} sourceKeys={sourceKeys.keys} filterAvailableSources curatedIds={collections.filter(row=>row.type==='curated').map(row=>row.id)} onSelect={row=>setCatalogChoice({userId:account.userId!,language:draft.languageCode,row})}/>:undefined}
    collectionOptions={[...collections.filter(item=>item.id!==freshChoice?.id).map(item=>({id:item.id,label:item.name})),...(freshChoice?[{id:freshChoice.id,label:freshChoice.name}]:[])].filter(item=>!account?.userId||sourceKeys.keys?.has("collection:"+item.id))}
    locale={locale}
    onDraftChange={setDraft}
    onClose={onClose}
    onApply={next=>{if(freshChoice&&next.collectionId===freshChoice.id)selectionScope?.onBrowseSelected?.(freshChoice);onApply(next);}}
    canApply={ready}
    countContent={countContent}
    sourceNotice={<>{sourceNotice}{account?.userId && material?.status === "ready" && sourceKeys.keys === undefined &&
      <DelayedReadNotice><ReadPlaceholder label={labelCopy.loading}/></DelayedReadNotice>}
      {account?.userId && sourceKeys.keys === null &&
      <p className={f.help} role="alert">{labelCopy.error} <button type="button" className={f.reset} onClick={sourceKeys.retry}>{labelCopy.retry}</button></p>}{labelsEnabled && labels.error ? <p className={f.help} role="alert">{labelCopy.error} <button type="button" className={f.reset} onClick={() => void labels.refresh()}>{labelCopy.retry}</button></p> : null}{sharedLabels.status==='error'&&<p className={f.help} role="alert">{labelCopy.sharingStatusError} <button type="button" onClick={()=>void sharedLabels.refresh()}>{labelCopy.retry}</button></p>}</>}
    showLabels={labelsEnabled||sharedLabelsEnabled}
    labelOptions={labelOptions}
    languageOptions={(material?.languages ?? []).map(language => ({ id: language.code, label: language.label }))}
    sourceOptions={(material?.dictionaries ?? []).map(source => ({ id: source.id, label: source.name }))}
  />;
}
