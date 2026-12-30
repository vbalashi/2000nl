import { EditorialExercise } from "@/components/library/catalog/EditorialExercise";
import { useExerciseFilters } from "./useExerciseFilters";

import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { useCollectionPreviews } from "@/lib/collectionPreview";
import { getUiMessages } from "@/lib/uiMessages";
import {useLanguageSourceKeys} from "@/lib/collections/useLanguageSourceKeys";
import {DelayedReadNotice} from "@/components/system/DelayedReadNotice";
import { getInterfaceCatalog, localizedField } from "@/lib/i18n/catalog";
import {usePersonalLabels} from '@/components/library/organization/usePersonalLabels';
import {useLabelSharingCatalog} from '@/components/library/sharing/useLabelSharingCatalog';
import {organizationCopy} from '@/components/library/organization/copy';
import {labelRows} from '@/lib/collections/labels/catalog';
import {useTrainingSourcePage} from '@/components/library/sharing/useTrainingSourcePage';
import React, { useState, useRef, useLayoutEffect, useEffect, useId, useCallback } from "react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { TrainingSetupOption } from "@/lib/training/setups/availability";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import type { TrainingSessionSize } from "@/lib/types";
import s from "./trainingSourcePicker.module.css";
import {SourceTypeControl,sourceTypeMatches,type SourceKind} from "@/components/practice/ui/SourceTypeControl";
import { BuilderChoice } from "@/components/practice/builder/BuilderChoice";
import { SearchField } from "@/components/practice/ui/SearchField";
import { IconAction } from "@/components/practice/ui/IconAction";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { Search, BookOpen, Folder, Layers, Share2, Check, ChevronUp, ChevronDown, LayoutGrid, Tag } from "lucide-react";

const editorialKinds = ["all", "collection", "editorial", "dictionary", "shared", "label"] as const;
type CollectionSourceKind = typeof editorialKinds[number];

const sourceIcons = {
  all: LayoutGrid,
  collection: Folder,
  editorial: Layers,
  dictionary: BookOpen,
  shared: Share2,
  label: Tag,
};

export function TrainingSourcePicker({
  languageCode,
  locale,
  lists,
  dictionaries,
  draft,
  onChange,
  disabled = false,
  renderSection,
  expanded = true,
  materialLoading = false,
  sourceSummary = "",
}: {
  languageCode?: string;
  locale: OnboardingLanguage;
  lists: TrainingSetupOption[];
  dictionaries: TrainingSetupOption[];
  draft: TrainingSetupDraft & { sessionSize: TrainingSessionSize };
  onChange: React.Dispatch<
    React.SetStateAction<
      TrainingSetupDraft & { sessionSize: TrainingSessionSize }
    >
  >;
  disabled?: boolean;
  expanded?: boolean;
  materialLoading?: boolean;
  sourceSummary?: string;
  /** Keeps query, type and paging state here while the builder places the toolbar. */
  renderSection?: (parts: {
    toolbar: React.ReactNode;
    content: React.ReactNode;
    summary: React.ReactNode;
  }) => React.ReactNode;
}) {
  const previews = useCollectionPreviews();
  const editorial = new Set(previews
    .filter(item => item.language === languageCode)
    .map(item => `curated:${item.listId}`));
  for (const list of lists) if (list.exercise) editorial.add(list.value);
  const hasEditorial = editorial.size > 0;
  const [search, setSearch] = useState(false),
    [query, setQuery] = useState(""),
    [selectedKind, setSelectedKind] = useState<CollectionSourceKind>("all");
  const kind: SourceKind = selectedKind === "editorial" ? "all" : selectedKind;
  const showEditorial = hasEditorial && selectedKind === "editorial";
  const showPersonal = hasEditorial && kind === "collection";
  const searchId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (search) inputRef.current?.focus();
  }, [search]);
  useEffect(() => {
    if (!expanded) {
      setSearch(false);
      setQuery("");
    }
  }, [expanded]);
  const closeSearch = () => {
    setSearch(false);
    setQuery("");
    searchRef.current?.focus();
  };
  useBackLayer(expanded && search, closeSearch);
  const showCollections=!showEditorial&&kind!=='dictionary'&&kind!=='label';
  const remote=useTrainingSourcePage(query,kind==='shared'?'received':kind==='collection'?'owned':'all',showCollections,languageCode);
  const {userId}=remote.scope??{userId:""};
  const scoped = Boolean(userId && languageCode);
  const eligibility = useLanguageSourceKeys(userId, languageCode, expanded, "training");
  const ownLabelsEnabled=Boolean(userId)&&process.env.NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED==='true';
  const sharedLabelsEnabled=Boolean(userId)&&process.env.NEXT_PUBLIC_LABEL_SHARING_ENABLED==='true';
  const showLabels = ownLabelsEnabled || sharedLabelsEnabled;
  const showOwnLabels = ownLabelsEnabled && !showPersonal && !showEditorial && kind !== "dictionary" && kind !== "shared";
  const showSharedLabels = sharedLabelsEnabled && !showEditorial && (kind === "all" || kind === "label" || kind === "shared");
  const ownLabels=usePersonalLabels(expanded && showOwnLabels,userId);
  const sharedLabels=useLabelSharingCatalog(userId,expanded && showSharedLabels);
  const labels=localizedField("sourcePicker", "labels")[locale];
  const labelCopy=organizationCopy(locale);
  const entries: Array<TrainingSetupOption & {kind:"dictionary"|"collection"|"label";server?:boolean}> = [
    ...dictionaries.map(x => ({ ...x, kind: "dictionary" as const })),
    ...lists.filter(x=>!remote.active||!x.value.startsWith('user:')).map(x => ({ ...x, kind: "collection" as const })),
    ...(ownLabelsEnabled?labelRows(ownLabels.snapshot,locale).map(({label,path})=>({value:label.id,label:path,kind:"label" as const,ownership:"owned" as const})):[]),
    ...(sharedLabels.data?.received??[]).map(group=>({value:group.labelId,label:group.name,kind:"label" as const,ownership:"received" as const})),
    ...(remote.active?remote.page.collections.map(row=>({value:'user:'+row.id,label:row.name,kind:'collection' as const,server:true,ownership:row.ownership})):[]),
  ];
  const listRef=useRef<HTMLDivElement>(null);
  const settledListHeight = useRef(0);
  const [edges,setEdges]=useState({top:false,bottom:false});
  const updateEdges = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const top = list.scrollTop > 1;
    const bottom = list.scrollTop + list.clientHeight < list.scrollHeight - 1;
    setEdges(previous => previous.top === top && previous.bottom === bottom ? previous : { top, bottom });
  }, []);
  const exercises = useExerciseFilters(
    lists.filter(x => x.exercise && (!scoped || eligibility.keys?.has(x.value))),
    locale, JSON.stringify([userId,languageCode]), kind === "all",
    () => {
      setSelectedKind("editorial");
      if (listRef.current) listRef.current.scrollTop = 0;
    },
  );
  const visible = entries.filter(x =>
    exercises.matches(x) &&
    (!scoped || eligibility.keys?.has(x.kind === "collection" ? x.value : x.kind + ":" + x.value)) &&
    (showEditorial ? x.kind === "collection" && editorial.has(x.value) :
      showPersonal ? x.kind === "collection" && x.value.startsWith("user:") && x.ownership !== "received" :
      sourceTypeMatches(kind,x.kind,x.ownership==='received')) &&
    (!search||x.server||[x.label, exercises.subtitle(x)].join(" ").toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale))),
  );
  if (hasEditorial) {
    // Surface the learner's own collections before a long editorial catalog.
    const rank = (value:string) => value.startsWith("user:") ? 0 : editorial.has(value) ? 2 : 1;
    visible.sort((a,b) => rank(a.value) - rank(b.value));
  }
  const labelLoading = (showOwnLabels && ownLabels.loading) || (showSharedLabels && sharedLabels.status === "loading");
  const loading = materialLoading || labelLoading ||
    (scoped && eligibility.keys === undefined) ||
    (showCollections && remote.active && remote.status === "loading");
  const viewKey = JSON.stringify([userId, locale, kind, showEditorial, query, search, exercises.key]);
  const settledView = useRef<{
    key: string;
    language: string | undefined;
    rows: typeof visible;
    draft: typeof draft;
    summary: string;
  } | null>(null);
  useLayoutEffect(() => {
    if (!expanded || settledView.current?.key !== viewKey) settledView.current = null;
    if (expanded && !loading) settledView.current = {key: viewKey, language: languageCode, rows: visible, draft, summary: sourceSummary};
  });
  // Keep the last committed presentation through the language and list reads.
  const retained = loading && expanded && settledView.current?.key === viewKey &&
    (materialLoading || settledView.current.language !== languageCode) ? settledView.current : null;
  const displayedRows = loading ? retained?.rows ?? [] : visible;
  const displayedDraft = retained?.draft ?? draft;
  const controlsDisabled = disabled || retained !== null;
  const editorialLabel = hasEditorial ? getUiMessages(locale).builderScope.collection : undefined;
  const loadingMessage = localizedField("sourcePicker", "loading")[locale];
  const summary = retained?.summary ?? (materialLoading
    ? expanded ? null : <ReadPlaceholder inline label={loadingMessage}/>
    : sourceSummary);
  const ownLabelError = showOwnLabels && ownLabels.error;
  const sharedLabelError = showSharedLabels && sharedLabels.status === "error";
  const entryKey=entries.map(x=>`${x.value}:${x.label}`).join("|");
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      if (!loading && expanded && list.clientHeight > 0) settledListHeight.current = list.clientHeight;
      updateEdges();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, [query, kind, showEditorial, search, entryKey, exercises.key, eligibility.keys, expanded, loading, updateEdges]);
  const scrollLabel=localizedField("sourcePicker", "scroll")[locale];
  const searchAction = (
    <IconAction
      ref={searchRef}
      label={labels[3]}
      className={s.searchAction}
      disabled={controlsDisabled}
      aria-expanded={search}
      aria-controls={searchId}
      onClick={() => {
        if (search) closeSearch();
        else {
          setSearch(true);
        }
      }}
    >
      <Search size={16} aria-hidden="true" />
    </IconAction>
  );
  const copy = getInterfaceCatalog(locale).features;
  const editorialLabels = {
    all: labels[0],
    collection: copy.wordProgress.goals.personal,
    editorial: copy.trainingCollections.catalog.title,
    dictionary: labels[1],
    shared: localizedField("sourcePicker", "shared")[locale],
    label: labelCopy.labels,
  };
  const filters = hasEditorial ? (
    <div className={s.collectionFilters}>
      <SegmentedControl standard label={localizedField("sourcePicker", "type")[locale]}>
        {editorialKinds.filter(value => value !== "label" || showLabels).map(value => {
          const Icon = sourceIcons[value];
          const label = editorialLabels[value];
          return (
            <BuilderChoice key={value} active={selectedKind === value} disabled={controlsDisabled}
              className={s.collectionChoice} aria-label={label} title={label} onClick={() => {
                if (selectedKind === value) return;
                exercises.reset();
                setSelectedKind(value);
                if (listRef.current) listRef.current.scrollTop = 0;
              }}>
              <Icon size={15} aria-hidden="true" />
              <span className={s.collectionChoiceLabel}>{label}</span>
            </BuilderChoice>
          );
        })}
      </SegmentedControl>
    </div>
  ) : <SourceTypeControl locale={locale} value={kind} onChange={setSelectedKind} disabled={controlsDisabled} showLabels={showLabels}/>;
  const selectedExercise = draft.materialMode === "collection" && !draft.librarySelection?.labelId &&
    !loading && visible.find(row => row.value === draft.listValue)?.exercise;
  const content = (
    <div data-onboarding="source-picker" className={s.source}>
      <div
        id={searchId}
        className={`${s.searchReveal} ${search ? s.searchOpen : ""}`}
        aria-hidden={!search}
        ref={node => {
          if (node) node.toggleAttribute("inert", !search);
        }}
      >
        <div>
          <SearchField className={s.searchField}><input
          ref={inputRef}
          disabled={controlsDisabled}
          aria-label={labels[3]}
          placeholder={labels[3]}
          value={query}
          maxLength={200}
          onChange={e => setQuery([...e.target.value].slice(0,100).join(''))}
          onKeyDown={e => {
            if (e.key === "Escape") {
              e.preventDefault();
              closeSearch();
            }
          }}
          /></SearchField>
        </div>
      </div>
      {!controlsDisabled && !loading && exercises.controls}
      <div className={s.source_window}>
      {edges.top&&<button type="button" className={`${s.edge} ${s.edgeTop}`} aria-label={scrollLabel[0]} onClick={()=>listRef.current?.scrollBy({top:-180,behavior:"smooth"})}><ChevronUp size={14}/></button>}
      <div ref={listRef} className={s.source_list} aria-busy={loading} style={loading && settledListHeight.current ? {minHeight: settledListHeight.current} : undefined} onScroll={updateEdges}>
        {loading && expanded && !retained?.rows.length && <ReadPlaceholder multiline label={loadingMessage}/>}
        {!loading&&showCollections&&remote.active&&remote.status==='error'&&<button type="button" onClick={()=>void remote.retry()}>{localizedField("sourcePicker", "retry")[locale]}</button>}
        {!loading && scoped && eligibility.keys === null && <button type="button" onClick={eligibility.retry}>{labelCopy.retry}</button>}
        {!loading&&ownLabelError&&<button type="button" onClick={()=>void ownLabels.refresh()}>{labelCopy.retry}</button>}
        {!loading&&sharedLabelError&&<button type="button" onClick={()=>void sharedLabels.refresh()}>{labelCopy.retry}</button>}
        {displayedRows.map((x) => {
          const typeLabel = x.kind === "label" ? labelCopy.labels
            : editorial.has(x.value) ? editorialLabel
            : localizedField("sourcePicker", x.kind === "dictionary" ? "dictionarySingular" : x.ownership === "received" ? "sharedSingular" : "collectionSingular")[locale];
          const active = x.kind==='label' ? displayedDraft.librarySelection?.labelId===x.value :
            !displayedDraft.librarySelection?.labelId && (x.kind==='dictionary'
              ? displayedDraft.materialMode==="all-dictionaries" ||
                (displayedDraft.materialMode==="selected-dictionaries"&&displayedDraft.dictionaryIds?.includes(x.value))
              : displayedDraft.materialMode==="collection"&&displayedDraft.listValue===x.value);
          return (
            <button
              disabled={disabled||loading||Boolean('disabled'in x&&x.disabled)}
              type="button"
              data-onboarding="source-option" data-source-value={x.value}
              key={x.kind + ":" + x.value}
              aria-label={hasEditorial ? [x.label, exercises.subtitle(x), typeLabel].filter(Boolean).join(", ") : x.label}
              aria-pressed={Boolean(active)}
              onClick={() => {
                if(remote.active&&'server'in x&&x.server){const row=remote.page.collections.find(row=>'user:'+row.id===x.value);if(row)remote.scope?.onTrainingResolved?.([row.id],[row]);}
                onChange(current=>{
                  const selection=current.librarySelection;
                  if (selection?.progress && x.kind === "collection" && x.value === current.listValue &&
                    (!languageCode || selection.languageCode === languageCode)) return current;
                  const criteria=selection?{query:selection.query,category:selection.category,languageCode:selection.languageCode}:undefined;
                  if(x.kind==='label')return {
                    ...current, materialMode:'all-dictionaries', listValue:'', dictionaryIds:undefined,
                    librarySelection:{query:criteria?.query??'',category:criteria?.category??'headwords',
                      ...((languageCode || criteria?.languageCode) ? {languageCode:languageCode || criteria?.languageCode} : {}),labelId:x.value,labelName:x.label},
                  };
                  // A different source keeps independent Library search criteria.
                  const librarySelection=selection?.labelId||selection?.articles||selection?.progress?(criteria?.query||criteria?.languageCode?criteria:undefined):selection;
                  if(x.kind==='collection')return {...current,materialMode:'collection',listValue:x.value,librarySelection:languageCode ? {...(librarySelection ?? {query:'',category:'headwords'}),languageCode} : librarySelection};
                  const ids=current.materialMode==='selected-dictionaries'?current.dictionaryIds??[]:[];
                  return {...current,materialMode:'selected-dictionaries',librarySelection,
                    dictionaryIds:ids.includes(x.value)?ids.filter(id=>id!==x.value):[...ids,x.value]};
                });
              }}
            >
              {!hasEditorial && (x.kind==="dictionary"?<BookOpen size={14}/>:x.kind==="label"?<Folder size={14}/>:x.ownership==="received"?<Share2 size={14}/>:<Layers size={14}/>)}
              <span className={hasEditorial ? s.collectionName : undefined}>{x.label}{x.exercise && <span className={s.exerciseMeta}>{exercises.subtitle(x)}</span>}</span>
              <span className={s.sourceMeta}><Check size={14} className={active ? s.checkVisible : s.checkHidden} aria-hidden="true"/><small>{typeLabel}</small></span>
            </button>
          );
        })}
        {!loading&&showCollections&&remote.active&&remote.page.nextCursor&&<button type="button" disabled={remote.more} onClick={()=>void remote.loadMore()}>{localizedField("sourcePicker", "more")[locale]}</button>}
        {!loading && (!scoped || eligibility.keys) && !visible.length && !labelLoading && !ownLabelError && !sharedLabelError && !(showCollections&&remote.active&&(remote.status==='loading'||remote.status==='error'||remote.page.nextCursor)) && <p className={s.empty}>{labels[4]}</p>}
      </div>
      {retained && retained.rows.length > 0 && <DelayedReadNotice><ReadPlaceholder inline className={s.loadingNotice} label={loadingMessage}/></DelayedReadNotice>}
      {edges.bottom&&<button type="button" className={`${s.edge} ${s.edgeBottom}`} aria-label={scrollLabel[1]} onClick={()=>listRef.current?.scrollBy({top:180,behavior:"smooth"})}><ChevronDown size={14}/></button>}
      </div>
      {selectedExercise && languageCode && (
        <EditorialExercise key={draft.listValue} exercise={selectedExercise} language={languageCode} locale={locale} />
      )}
    </div>
  );
  const toolbar=<div className={`${s.source_toolbar} ${hasEditorial ? s.collectionToolbar : ""}`}>{searchAction}{filters}</div>;
  return renderSection ? renderSection({ toolbar, content, summary }) : (
    <>
      {toolbar}
      {content}
    </>
  );
}
