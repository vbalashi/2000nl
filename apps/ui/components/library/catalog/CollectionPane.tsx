"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { ArrowRight, ListFilter } from "lucide-react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { LibraryHeadwordGroupResultsList } from "@/components/training/wordlist/LibraryHeadwordGroupResultsList";
import { buildLibraryHeadwordGroupResults, type LibraryHeadwordGroupResult } from "@/components/training/wordlist/libraryHeadwordGroupResults";
import type { CollectionPreview } from "@/lib/collectionPreview";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import { getUiMessages } from "@/lib/uiMessages";
import { previewArtUrl } from "@/lib/preview";
import { EMPTY_LIBRARY_ENTRY_FILTERS } from "@/lib/platform/librarySearchScope";
import { fetchPlatformV2LibraryGroupPage, type PlatformV2LibraryGroupPage } from "@/lib/platform/platformV2LibraryClient";
import { catalogCopy } from "./copy";
import type { CatalogEntry } from "./model";
import s from "./collectionPane.module.css";

type Props = {
  userId: string;
  language: string;
  entry: CatalogEntry;
  locale: InterfaceLanguage;
  art?: CollectionPreview;
  onOpen: (button: HTMLButtonElement) => void;
};

type Read = {
  rows: LibraryHeadwordGroupResult[];
  matches: Set<string>;
  unavailable: boolean;
  status: "loading" | "ready" | "error" | "inaccessible";
};

function emptyRead(): Read {
  return { rows: [], matches: new Set(), unavailable: false, status: "loading" };
}

// Each mounted pane owns one selection. Never reuse rows or a cursor across scopes.
function useCollectionRows(userId: string, language: string, id: string) {
  const [read, setRead] = useState(emptyRead);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const rows = new Map<string, LibraryHeadwordGroupResult>();
    const matches = new Set<string>();
    const seen = new Set<string>();
    let unavailable = false;
    function append(page: PlatformV2LibraryGroupPage) {
      if (signal.aborted || !page.librarySearch) return;
      const { matchingEntryIds, unavailableEntryCount } = page.librarySearch;
      unavailable ||= Boolean(unavailableEntryCount);
      for (const id of matchingEntryIds) matches.add(id);
      for (const row of buildLibraryHeadwordGroupResults(page.groups, matchingEntryIds)) {
        rows.set(row.headwordGroupId, row);
      }
      setRead({ rows: [...rows.values()], matches: new Set(matches), unavailable,
        status: page.nextGroupCursor ? "loading" : "ready" });
    }
    async function load() {
      let cursor: string | null = null;
      do {
        const page: PlatformV2LibraryGroupPage = await fetchPlatformV2LibraryGroupPage({
          expectedUserId: userId, contentLanguageCode: language, query: "", cursor, signal,
          cardTypeId: "word-to-definition", translationTargetLanguageCode: null,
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
    setRead(emptyRead());
    // Avoid starting a request for each intermediate selection during rapid browsing.
    const timer = setTimeout(() => {
      void load().catch(error => {
        if (!signal.aborted) setRead({ ...emptyRead(),
          status: error?.kind === "material-unavailable" ? "inaccessible" : "error" });
      });
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [userId, language, id, attempt]);
  return { ...read, retry: () => setAttempt(n => n + 1) };
}

export function CollectionPane({userId, language, entry, locale, art, onOpen}: Props) {
  const {collection, badge, topic} = entry;
  const read = useCollectionRows(userId, language, collection.id);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState<string>();
  const copy = catalogCopy(locale);
  const {library, librarySearch} = getUiMessages(locale);
  const url = art && previewArtUrl(art);
  // A new error handler makes next/image reassign src on every list update.
  const hideFailedCover = useCallback(() => setFailed(url), [url]);
  return (
    <section className={s.pane} aria-label={collection.name}>
      <div className={s.cover}>
        <div className={s.title}>
          <p>{badge}{topic && <> · {copy.topicLabel(topic)}</>}</p>
          <h2 lang={language} dir="auto">{collection.name}</h2>
          <ActionButton variant="primary" onClick={event => onOpen(event.currentTarget)}>
            <ListFilter size={16} aria-hidden />{copy.open}<ArrowRight size={15} aria-hidden className="rtl:-scale-x-100"/>
          </ActionButton>
        </div>
        {art && url && failed !== url && <Image key={url} src={url} alt="" width={576} height={500}
          unoptimized className={s.art} onError={hideFailedCover} />}
      </div>
      {read.unavailable && <p role="status">{library.unavailableCollectionSource}</p>}
      {read.rows.length > 0 && <LibraryHeadwordGroupResultsList appearance="plain" interfaceLanguage={locale}
        results={read.rows} selectedHeadwordGroupId={selected}
        onSelect={row => setSelected(previous => previous === row.headwordGroupId ? null : row.headwordGroupId)}
        renderSelection={row => row.group.entries.map(sense => {
          if (sense.kind !== "sense-card" || !read.matches.has(sense.entryId)) return null;
          const summary = sense.contentNodes.find(node => node.contentNodeId === sense.summaryContentNodeId);
          return summary?.text && <p key={sense.entryId} lang={language} dir="auto" className={s.definition}>{summary.text}</p>;
        })} />}
      {read.status === "loading" && <p role="status">{librarySearch.loadingMore}</p>}
      {read.status === "ready" && !read.rows.length && <p role="status">{library.emptyCollection}</p>}
      {(read.status === "error" || read.status === "inaccessible") && <div role="alert">
        <p>{read.status === "error" ? librarySearch.error : library.materialUnavailable}</p>
        <ActionButton onClick={read.retry}>{librarySearch.retry}</ActionButton>
      </div>}
    </section>
  );
}
