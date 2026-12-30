"use client";

import { usePrimaryTranslationLanguage } from "@/components/practice/article/AdditionalCardTranslation";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import Image from "next/image";
import { ArrowLeft, ChevronRight, Play } from "lucide-react";
import { LibraryWordDetail } from "@/components/training/library-v2/LibraryWordDetail";
import { WordDetailsCloseProvider } from "@/components/training/WordDetailsHeader";
import { WordDetailDrawer } from "@/components/training/wordlist/WordDetailDrawer";
import { useLibraryMobile } from "@/components/training/wordlist/useLibraryMobile";
import { organizationCopy } from "@/components/library/organization/copy";
import { localizedField } from "@/lib/i18n/catalog";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { LibraryHeadwordGroupResultsList } from "@/components/training/wordlist/LibraryHeadwordGroupResultsList";
import { buildLibraryHeadwordGroupResults, type LibraryHeadwordGroupResult } from "@/components/training/wordlist/libraryHeadwordGroupResults";
import type { CollectionPreview } from "@/lib/collectionPreview";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import { getUiMessages } from "@/lib/uiMessages";
import { previewArtUrl } from "@/lib/preview";
import { EMPTY_LIBRARY_ENTRY_FILTERS } from "@/lib/platform/librarySearchScope";
import { fetchPlatformV2LibraryGroupPage, type PlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import { EditorialExercise } from "./EditorialExercise";
import { SavePick } from "./SavePick";
import { catalogCopy } from "./copy";
import type { CatalogEntry } from "./model";
import s from "./collectionPane.module.css";

export type CollectionArticleOptions = {
  translationLang?: string | null;
  articleActions?: Pick<ComponentProps<typeof WordDetailDrawer>,
    "userLists" | "onListsUpdated" | "onOpenListMembership" | "onTrainWord">;
};

type Props = CollectionArticleOptions & {
  selected: string | null;
  onSelect: (group: string | null) => void;
  onBack?: () => void;
  onPractice?: () => void;
  userId: string;
  language: string;
  entry: CatalogEntry;
  locale: InterfaceLanguage;
  art?: CollectionPreview;
  onOpen: (button: HTMLButtonElement) => void;
};

type Read = {
  rows: LibraryHeadwordGroupResult[];
  unavailable: boolean;
  status: "loading" | "ready" | "error" | "inaccessible";
};

function emptyRead(): Read {
  return { rows: [], unavailable: false, status: "loading" };
}

// Each mounted pane owns one selection. Never reuse rows or a cursor across scopes.
function useCollectionRows(userId: string, language: string, id: string, translationTargetLanguageCode: string | null) {
  const [read, setRead] = useState(emptyRead);
  const [attempt, setAttempt] = useState(0);
  const previousLanguage = useRef(translationTargetLanguageCode);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const rows = new Map<string, LibraryHeadwordGroupResult>();
    const seen = new Set<string>();
    let unavailable = false;
    function append(page: PlatformV2LibraryGroupPage) {
      if (signal.aborted || !page.librarySearch) return;
      const { matchingEntryIds, unavailableEntryCount } = page.librarySearch;
      unavailable ||= Boolean(unavailableEntryCount);
      for (const row of buildLibraryHeadwordGroupResults(page.groups, matchingEntryIds)) {
        rows.set(row.headwordGroupId, row);
      }
      setRead({ rows: [...rows.values()], unavailable,
        status: page.nextGroupCursor ? "loading" : "ready" });
    }
    async function load() {
      let cursor: string | null = null;
      do {
        const page: PlatformV2LibraryGroupPage = await fetchPlatformV2LibraryGroupPage({
          expectedUserId: userId, contentLanguageCode: language, query: "", cursor, signal,
          cardTypeId: "word-to-definition", translationTargetLanguageCode,
          libraryScope: { dictionaryIds: null, filters: EMPTY_LIBRARY_ENTRY_FILTERS,
            material: { kind: "collection", id, collectionType: "curated" } },
          onPartial: append,
        });
        if (signal.aborted) return;
        if (!page.librarySearch) throw new Error("missing_collection_scope");
        append(page);
        cursor = page.nextGroupCursor;
        if (cursor && seen.has(cursor)) throw new Error("repeated_collection_cursor");
        if (cursor) seen.add(cursor);
      } while (cursor);
    }
    // A late first preference only enriches existing source rows. Keep
    // the article and scroll mounted while the scoped lookup revalidates.
    const resolvingPreference = previousLanguage.current === null &&
      translationTargetLanguageCode !== null && translationTargetLanguageCode !== "off";
    previousLanguage.current = translationTargetLanguageCode;
    if (!resolvingPreference) setRead(emptyRead());
    // Avoid starting a request for each intermediate selection during rapid browsing.
    const timer = setTimeout(() => {
      void load().catch(error => {
        if (!signal.aborted) setRead({ ...emptyRead(),
          status: error?.kind === "material-unavailable" ? "inaccessible" : "error" });
      });
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [userId, language, id, translationTargetLanguageCode, attempt]);
  return { ...read, retry: () => setAttempt(n => n + 1) };
}

export function CollectionPane({
  userId, language, entry, locale, art, onOpen, onPractice, onBack, articleActions, translationLang = null, selected, onSelect,
}: Props) {
  const {collection, badge, topic} = entry;
  const target = usePrimaryTranslationLanguage(language, translationLang);
  const read = useCollectionRows(userId, language, collection.id, target);
  const mobile = useLibraryMobile();
  const previousFocus = useRef<HTMLElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const desktop = useRef<HTMLDivElement>(null);
  const singleColumn = Boolean(onBack);
  useEffect(() => {
    if (singleColumn) back.current?.focus({preventScroll:true});
  }, [singleColumn]);
  const [failed, setFailed] = useState<string>();
  const copy = catalogCopy(locale);
  const {library, librarySearch} = getUiMessages(locale);
  const url = art && previewArtUrl(art);
  // A new error handler makes next/image reassign src on every list update.
  const hideFailedCover = useCallback(() => setFailed(url), [url]);
  const row = read.rows.find(item => item.headwordGroupId === selected);
  const selection = row && {entryId:row.selectedEntryId, headword:row.headword, contentLanguageCode:language};
  const article = {
    ...articleActions, userLists:articleActions?.userLists ?? [], userId, initialGroup:row?.group,
    contentLanguageCode:language, interfaceLanguage:locale, currentCollection:collection,
  };
  const practiceLabel = localizedField("libraryWordSelection", "train")[locale];
  const closeWord = () => {
    onSelect(null);
    const button = previousFocus.current;
    requestAnimationFrame(() => button?.focus({preventScroll:true}));
  };
  // Reserve the article step during a fresh access check on Forward. Only a
  // row actually returned by the new scoped read may supply the article.
  useBackLayer(Boolean(selected && (selection || read.status === "loading")), closeWord, 0, () => onSelect(selected));
  useEffect(() => {
    if (selected && !row && read.status !== "loading") onSelect(null);
  }, [selected, row, read.status, onSelect]);
  useEffect(() => {
    if (row && !mobile) desktop.current?.focus({preventScroll:true});
  }, [row, mobile]);

  return <>
    <div className={s.frame} data-single={singleColumn || undefined} onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Nested dialogs and menus own Escape, including native dialog cancellation.
      if (event.target instanceof Element && event.target.closest('dialog,[role="dialog"],[role="menu"],[role="listbox"],[popover]')) return;
      if (selection) closeWord();
      else onBack?.();
    }}>
      <section className={s.pane} aria-label={collection.name} hidden={Boolean(selection && !mobile)}>
        {onBack && <button className={s.back} type="button" ref={back} onClick={onBack}
          aria-label={organizationCopy(locale).back + " · " + copy.tab}>
          <ArrowLeft size={17} aria-hidden className="rtl:-scale-x-100"/>{copy.tab}
        </button>}
        <div className={s.cover} lang={locale}>
          {art && url && failed !== url && <Image key={url} src={url} alt="" width={576} height={500}
            unoptimized className={s.art} onError={hideFailedCover} />}
          <div className={s.title}>
            <p>{entry.exercise ? copy.tab : copy.tab + " · " + (topic ? copy.topicLabel(topic) : badge)}</p>
            <h2 lang={language} dir="auto">{collection.name}</h2>
            <button type="button" className={s.open} onClick={event => onOpen(event.currentTarget)}>
              {copy.open}<ChevronRight aria-hidden size={14} className="rtl:-scale-x-100" />
            </button>
          </div>
          {onPractice && <div className={s.actions}>
            <ActionButton variant="primary" onClick={onPractice}>
              <Play size={15} aria-hidden />
              {practiceLabel}<span className="sr-only"> {collection.name}</span>
            </ActionButton>
            {art && <SavePick collection={art} locale={locale} />}
          </div>}
        </div>
        {entry.exercise && <EditorialExercise exercise={entry.exercise} language={language} locale={locale} />}
        {read.unavailable && <p role="status">{library.unavailableCollectionSource}</p>}
        {read.rows.length > 0 && <LibraryHeadwordGroupResultsList appearance="plain" interfaceLanguage={locale}
          results={read.rows} selectedHeadwordGroupId={selected}
          onSelect={result => {
            previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            onSelect(result.headwordGroupId);
          }} />}
        {read.status === "loading" && <ReadPlaceholder label={librarySearch.loadingMore}/>}
        {read.status === "ready" && !read.rows.length && <p role="status">{library.emptyCollection}</p>}
        {(read.status === "error" || read.status === "inaccessible") && <div role="alert">
          <p>{read.status === "error" ? librarySearch.error : library.materialUnavailable}</p>
          <ActionButton onClick={read.retry}>{librarySearch.retry}</ActionButton>
        </div>}
      </section>
      {selection && !mobile && <div ref={desktop} tabIndex={-1} className={s.article}>
        <WordDetailsCloseProvider onClose={closeWord} interfaceLanguage={locale}>
          <LibraryWordDetail {...article} {...selection} translationTargetLanguageCode={translationLang} />
        </WordDetailsCloseProvider>
      </div>}
    </div>
    {selection && mobile && <WordDetailDrawer {...article} selection={selection} open
      onClose={closeWord} backEnabled={false} translationLang={translationLang} />}
  </>;
}
