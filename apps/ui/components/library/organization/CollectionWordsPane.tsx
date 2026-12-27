"use client";

import React, { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, CheckCircle2, ChevronDown, ChevronRight, Folder, Gamepad2,
  Info, MoreHorizontal, Pencil, Play, Tags, X,
} from "lucide-react";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { useAccountMaterial } from "@/components/practice/material/AccountMaterialProvider";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { OverviewScroll } from "@/components/practice/ui/OverviewScroll";
import { SearchField } from "@/components/practice/ui/SearchField";
import { SettingsHelp } from "@/components/practice/settings/SettingsHelp";
import { LibraryWordDetail } from "@/components/training/library-v2/LibraryWordDetail";
import { WordDetailsCloseProvider } from "@/components/training/WordDetailsHeader";
import { WordDetailDrawer } from "@/components/training/wordlist/WordDetailDrawer";
import { useLibraryMobile } from "@/components/training/wordlist/useLibraryMobile";
import { DelayedReadNotice } from "@/components/system/DelayedReadNotice";
import type { CollectionArticleOptions } from "@/components/library/catalog/CollectionPane";
import { containsCollectionWord, useCollectionWords } from "@/lib/collections/useCollectionWords";
import { getInterfaceCatalog, formatMessage } from "@/lib/i18n/catalog";
import { EMPTY_LIBRARY_ENTRY_FILTERS } from "@/lib/platform/librarySearchScope";
import { materialLearningLanguages } from "@/lib/training/material/selection";
import type { WordListSummary } from "@/lib/types";
import { formatUiCount } from "@/lib/uiMessages";
import { librarySelectionToTraining, type LibraryTrainingHandoff } from "@/lib/vocabulary/libraryTrainingHandoff";
import { CollectionAccessIcon } from "./CollectionAccessIcon";
import { CollectionDetailsPanel, type CollectionDetailsPanelProps } from "./CollectionDetailsPanel";
import overlays from "@/components/practice/library/libraryOverlays.module.css";
import organization from "./organization.module.css";
import s from "./collectionWords.module.css";

const WORDS_PER_PAGE = 100;

export type CollectionWordFilter = { progress: "all" | "known" | "remaining"; contains?: string };
export type CollectionBrowser = CollectionArticleOptions & {
  userId: string;
  language: string;
  active: boolean;
  collection: WordListSummary;
  linkedSource?: string;
  onTrainSelection?: (selection: LibraryTrainingHandoff) => void;
  onViewWords: (collection: WordListSummary, filter?: CollectionWordFilter) => void;
  onMore?: (anchor: HTMLButtonElement, collection: WordListSummary, viewWords: () => void) => void;
  trainingNotice?: string;
};

function CollectionAbout({panel, onEdit}: {panel: CollectionDetailsPanelProps; onEdit: () => void}) {
  const {details, labelNames, locale, onLabels, onSave} = panel;
  const {collectionWords: words, collectionDetails: copy, libraryOrganization: t} = getInterfaceCatalog(locale).features;
  const source = details.source;
  const hasSource = source && Object.values(source).some(Boolean);
  const canEdit = details.capabilities.canEditDetails && onSave;
  const canLabel = details.capabilities.canEditLabels && onLabels;
  const href = source?.url && /^https?:\/\//i.test(source.url) ? source.url : null;
  const kind = source?.materialKind && copy[source.materialKind];
  const origin = source?.originKind && (source.originKind === "local_file" ? copy.localFile : copy[source.originKind]);
  const date = source?.publishedOn && new Intl.DateTimeFormat(locale, {
    year:"numeric", month:"long", day:"numeric", timeZone:"UTC", calendar:"gregory",
  }).format(new Date(source.publishedOn + "T12:00:00Z"));
  return <div className={s.about}>
    {(details.description || canEdit) && <div>
      <div className={s.aboutHeading}>
        {details.description && <h3>{copy.description}</h3>}
        {canEdit && <button type="button" onClick={onEdit}>
          <Pencil size={14} aria-hidden/>{details.description || hasSource ? copy.editDetails : copy.addDetails}
        </button>}
      </div>
      {details.description && <p dir="auto">{details.description}</p>}
    </div>}
    {hasSource && <div>
      <h3>{copy.source}</h3>
      {source.materialTitle && <strong dir="auto">{source.materialTitle}</strong>}
      {(kind || origin) && <p>{[kind,origin].filter(Boolean).join(" · ")}</p>}
      {source.fileName && <p dir="auto">{source.fileName}</p>}
      <div className={s.source}>
        {(source.creatorName || date) && <span>{[source.creatorName,date].filter(Boolean).join(" · ")}</span>}
        {href && <a target="_blank" rel="noreferrer" href={href}><ArrowUpRight size={14} aria-hidden/>{words.openSource}</a>}
      </div>
    </div>}
    {(labelNames.length > 0 || canLabel) && <div>
      <div className={s.aboutHeading}>
        {labelNames.length > 0 && <h3>{t.labels}</h3>}
        {canLabel && <button type="button" onClick={onLabels}><Tags size={14} aria-hidden/>
          {labelNames.length ? words.editLabels : words.addLabels}
        </button>}
      </div>
      {labelNames.length > 0 && <div className={s.labels}>{labelNames.map((name,index) =>
        <span key={index}><Folder size={14} aria-hidden/><bdi>{name}</bdi></span>)}</div>}
    </div>}
  </div>;
}

export function CollectionWordsPane({browser, panel}: {browser: CollectionBrowser; panel: CollectionDetailsPanelProps}) {
  const {userId, language, active, onTrainSelection, onViewWords, onMore, articleActions, translationLang = null} = browser;
  const {locale, details, isShared, isReceived, publisher, onClose, saving} = panel;
  const {features, ui:{library,librarySearch,article:articleCopy}} = getInterfaceCatalog(locale);
  const {collectionWords: copy, libraryOrganization: t, libraryWordSelection: actions, collectionDetails: fields} = features;
  const mobile = useLibraryMobile();
  const games = useContext(WordGamesContext);
  const material = useAccountMaterial();
  const kind = publisher ? "editorial" : isReceived ? "received" : "user";
  const collection = {...browser.collection, name:details.name, ...(isReceived && {ownership:"received" as const})};
  const read = useCollectionWords({owner:userId, language, id:details.id, kind, enabled:active, revision:material?.snapshot?.revision});
  const ready = read.status === "ready" ? read : null;
  const [about, setAbout] = useState(false);
  const [editor, setEditor] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [progress, setProgress] = useState<CollectionWordFilter["progress"]>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(WORDS_PER_PAGE);
  const [articleId, setArticleId] = useState<string>();
  const articlePane = useRef<HTMLDivElement>(null);
  const wordsScroll = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement>();
  const back = useRef<HTMLButtonElement>(null);
  const infoId = useId();
  const contains = query.trim();
  const filter = {progress, ...(contains ? {contains} : {})};
  const narrowed = progress !== "all" || Boolean(contains);
  const viewWords = () => {
    if (!material && narrowed) setFallback(true);
    else onViewWords(collection, material ? filter : undefined);
  };
  const canBrowse = read.status !== "unavailable" && Boolean(details.description || panel.labelNames.length || details.capabilities.canEditDetails ||
    details.capabilities.canEditLabels || details.source && Object.values(details.source).some(Boolean));
  const rows = useMemo(() => ready?.words.filter(word =>
    (progress === "all" || word.known === (progress === "known")) &&
    (!contains || containsCollectionWord(word, contains))) ?? [], [ready?.words, contains, progress]);
  const selected = ready?.words.find(word => word.id === articleId);
  const article = {
    ...articleActions, userLists:articleActions?.userLists ?? [], userId, contentLanguageCode:language,
    interfaceLanguage:locale, currentCollection:collection,
    onListsUpdated: async () => { ready?.retry(); await articleActions?.onListsUpdated?.(); },
  };
  const selection = selected && {entryId:selected.id, headword:selected.word, contentLanguageCode:language};
  const closeWord = () => {
    setArticleId(undefined);
    const button = opener.current;
    requestAnimationFrame(() => (button?.isConnected ? button : back.current)?.focus({preventScroll:true}));
  };
  const available = useRef(rows);
  available.current = rows;
  useBackLayer(Boolean(about && canBrowse), () => setAbout(false), -1, () => setAbout(true));
  useBackLayer(Boolean(selection), closeWord, 0, () => {
    if (available.current.some(word => word.id === articleId)) setArticleId(articleId);
  });
  useEffect(() => {
    if (mobile && active && !articleId) back.current?.focus({preventScroll:true});
  }, [active, mobile, articleId]);
  useEffect(() => {
    if (articleId && !mobile && active) articlePane.current?.focus({preventScroll:true});
  }, [articleId, mobile, active]);
  useEffect(() => {
    if (articleId && !selected && read.status !== "loading") setArticleId(undefined);
  }, [articleId, selected, read.status]);
  const canPractice = active && !ready?.refreshing && rows.length > 0 && !games?.active && !games?.pending &&
    (!material || material.userId === userId && material.status === "ready" && material.snapshot &&
      materialLearningLanguages(material.snapshot.document, material.catalog).some(item => item.code === language && !item.paused));
  const train = () => {
    if (!canPractice || !onTrainSelection) return;
    const handoff = librarySelectionToTraining({
      languageCode:language, collection:{id:details.id, type:collection.type, ...filter},
      filters:EMPTY_LIBRARY_ENTRY_FILTERS, query:"",
    });
    const title = [details.name, progress !== "all" && copy[progress], contains].filter(Boolean).join(" · ").slice(0,160);
    onTrainSelection({...handoff, start:{title}});
  };
  const groupCount = useMemo(() => rows.every(word => word.groupId) ? new Set(rows.map(word => word.groupId)).size : 0, [rows]);
  const access = publisher ? formatMessage(t.byPublisher, {publisher}) : isReceived ? t.received : isShared ? t.sharedByYou : t.private;
  const counts = ready && {all:ready.total, known:ready.known, remaining:ready.total - ready.known};
  const numbers = new Intl.NumberFormat(locale);
  if (read.status === "unavailable") return <div className={s.content}>
    <button type="button" onClick={onClose}><ArrowLeft size={17} className="rtl:-scale-x-100" aria-hidden/>{t.collections}</button>
    <p role="alert">{library.materialUnavailable}</p>
  </div>;
  return <div className={s.frame} onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented ||
      event.target instanceof Element && event.target.closest('dialog,[role="dialog"],[role="menu"],[role="listbox"],[popover]')) return;
    event.preventDefault();
    if (selection) closeWord();
    else if (about) setAbout(false);
    else onClose();
  }}>
    <div className={s.viewport} hidden={Boolean(selection && !mobile)}>
      <OverviewScroll scrollRef={wordsScroll} label={details.name} hero={null}>
      <div className={s.content}>
      <header className={s.header}>
        <button className={s.back} type="button" ref={back} onClick={onClose}>
          <ArrowLeft size={17} className="rtl:-scale-x-100" aria-hidden/>{t.collections}
        </button>
        <h2 dir="auto">
          {browser.linkedSource && <small className={s.linkedSource}>{browser.linkedSource}</small>}
          {details.name}
        </h2>
        {onMore && <button className={s.more} type="button" aria-label={t.more} aria-haspopup="menu" onClick={event => onMore(event.currentTarget, collection, viewWords)}>
          <MoreHorizontal size={19} aria-hidden/>
        </button>}
        <button className={s.close} type="button" aria-label={t.close} onClick={onClose}><X size={18} aria-hidden/></button>
      </header>
      <div className={s.meta}>
        <span><CollectionAccessIcon shared={isShared} received={isReceived} label={access}/>{access}</span>
        {ready && <span>{formatUiCount(locale,ready.total,t,"meaning")}</span>}
        {isReceived && <span>{fields.readOnlyLabel}<SettingsHelp label={fields.readOnlyLabel} text={fields.readOnly}/></span>}
        {canBrowse && <button type="button" aria-expanded={about} aria-controls={infoId} onClick={() => setAbout(!about)}>
          <Info size={15} aria-hidden/>{copy.about}<ChevronDown size={14} aria-hidden/>
        </button>}
      </div>
      <div id={infoId} hidden={!about || !canBrowse}>{about && canBrowse && <CollectionAbout panel={panel} onEdit={() => setEditor(true)}/>}</div>
      <div className={s.actions}>
        {onTrainSelection && <button className={s.train} type="button" disabled={!canPractice} onClick={train}>
          <Play size={16} aria-hidden/>{actions.train}
        </button>}
        {games && language === "nl" && <button className={s.game} type="button" disabled={!canPractice || !groupCount}
          onClick={() => games.onOpen({kind:"scope", total:groupCount, selection:{
            all:true, groups:[], language, query:"", category:"browse", dictionaryIds:null,
            filters:EMPTY_LIBRARY_ENTRY_FILTERS, material:{kind:"collection",id:details.id,collectionType:collection.type,...filter},
          }})}><Gamepad2 size={17} aria-hidden/>{actions.play}</button>}
        <button className={s.open} type="button" onClick={viewWords}>{copy.open}<ArrowUpRight size={16} aria-hidden/></button>
      </div>
      {browser.trainingNotice && <p role="status">{browser.trainingNotice}</p>}
      {read.status === "loading" && <DelayedReadNotice><ReadPlaceholder label={t.loading}/></DelayedReadNotice>}
      {read.status === "error" && <div role="alert">{librarySearch.error} <ActionButton onClick={read.retry}>{librarySearch.retry}</ActionButton></div>}
      {ready && counts && <>
        {(ready.total > 20 || query) && <SearchField className={s.search}>
          <input type="search" aria-label={library.search} placeholder={library.searchPlaceholder} maxLength={200}
            value={query} onChange={event => {setLimit(WORDS_PER_PAGE); setQuery(event.target.value);}}/>
        </SearchField>}
        <div className={s.filters} role="group" aria-label={library.filters}>
          {(["all","known","remaining"] as const).map(value => <button key={value} type="button" aria-pressed={progress === value}
            onClick={() => {setLimit(WORDS_PER_PAGE); setProgress(value);}}>{copy[value]} <span>{numbers.format(counts[value])}</span></button>)}
        </div>
        {!ready.total ? <p role="status">{library.emptyCollection}</p> : !rows.length ?
          <div className={s.none}><p role="status">{library.noWords}</p>
            <button type="button" onClick={() => {setLimit(WORDS_PER_PAGE); setProgress("all"); setQuery("");}}>{library.clearFilters}</button>
          </div> : <ul className={s.words}>
            {rows.slice(0,limit).map(word => <li key={word.id}>
              <button type="button" onClick={event => {opener.current = event.currentTarget; setArticleId(word.id);}}>
                <span lang={language} dir="auto"><strong>{word.word}</strong>{word.definition && <small>{word.definition}</small>}</span>
                {word.known && <span className={s.known}><CheckCircle2 size={15} aria-hidden/>{articleCopy.known}</span>}
                <ChevronRight className="rtl:-scale-x-100" size={16} aria-hidden/>
              </button>
            </li>)}
          </ul>}
        {rows.length > limit && <button className={s.load} type="button" onClick={() => setLimit(limit + WORDS_PER_PAGE)}>
          {t.moreResults} · {numbers.format(limit)} / {numbers.format(rows.length)}
        </button>}
      </>}
      </div>
      </OverviewScroll>
    </div>
    {active && selection && <div className={s.article} ref={articlePane} tabIndex={-1} data-collection-article>
      {mobile ? <WordDetailDrawer {...article} selection={selection} open backEnabled={false} onClose={closeWord} translationLang={translationLang}/> :
        <WordDetailsCloseProvider onClose={closeWord} interfaceLanguage={locale}>
          <LibraryWordDetail {...article} {...selection} revealActiveMeaning translationTargetLanguageCode={translationLang}/>
        </WordDetailsCloseProvider>}
    </div>}
    {fallback && <DialogSurface className={overlays.dialog} aria-label={copy.open} onDismiss={() => setFallback(false)}>
      <div className={organization.editor}>
        <p>{copy.wholeCollection}</p>
        <footer><ActionButton onClick={() => setFallback(false)}>{t.cancel}</ActionButton>
          <ActionButton variant="primary" onClick={() => {setFallback(false); onViewWords(collection);}}>{copy.open}</ActionButton></footer>
      </div>
    </DialogSurface>}
    {editor && <DialogSurface className={overlays.dialog} aria-label={fields.editDetails} onDismiss={() => !saving && setEditor(false)}>
      <CollectionDetailsPanel {...panel} details={{...details,itemCount:ready?.total ?? null}} editorOnly onClose={() => setEditor(false)}/>
    </DialogSurface>}
  </div>;
}
