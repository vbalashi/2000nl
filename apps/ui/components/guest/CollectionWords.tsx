"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ArticleContentNode, ArticleMeaningDetails } from "@/components/practice/article/ArticleContent";
import { ProductionArticleReading } from "@/components/practice/article/ProductionArticleReading";
import { LibraryResultList } from "@/components/practice/library/LibraryResultList";
import overlays from "@/components/practice/library/libraryOverlays.module.css";
import results from "@/components/practice/library/libraryResults.module.css";
import workspace from "@/components/practice/library/libraryWorkspace.module.css";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { IconAction } from "@/components/practice/ui/IconAction";
import { SearchField } from "@/components/practice/ui/SearchField";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { WordIdentity } from "@/components/practice/ui/WordIdentity";
import { useHeadwordFit } from "@/components/training/useHeadwordFit";
import { useLibraryMobile } from "@/components/training/wordlist/useLibraryMobile";
import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import type { GuestCollection, GuestWord } from "./guestLibrary";

type Props = {
  collection: GuestCollection;
  words: readonly GuestWord[];
  startedOnly: boolean;
  close: () => void;
  login: () => void;
};

function DetailHeading({ word, language, children }: {
  word: string; language: string; children: React.ReactNode;
}) {
  const singleWord = !/\s/.test(word.trim());
  const fit = useHeadwordFit(word, singleWord);
  // Long compounds need the whole line on phones. Keep the close target intact.
  const stacked = singleWord && word.length > 18;
  const layout = stacked
    ? "flex-col-reverse items-end max-sm:-mx-2 sm:flex-row sm:items-start sm:gap-3"
    : "items-start gap-3";
  const size = stacked
    ? "text-[length:var(--reading-headword-long-size,32px)] sm:text-[length:var(--practice-text-headword)]"
    : "text-[length:var(--practice-text-headword)]";
  return <header className={`flex ${layout}`}>
    <div ref={fit.row} className="flex w-full min-w-0" dir="auto" lang={language}>
      <h2 ref={fit.word} className={`min-w-0 font-sense-serif font-medium leading-tight tracking-[-0.035em] ${size}`}>
        {word}
      </h2>
    </div>
    {children}
  </header>;
}

// Do not carry search or an open definition to a different publication.
export function CollectionWords(props: Props) {
  return <PublishedWords key={props.collection.slug + String(props.startedOnly)} {...props} />;
}

// The public projection has no entry IDs. Number only exact duplicates, before filtering.
function publicationRows(words: readonly GuestWord[]) {
  const occurrences = new Map<string, number>();
  return words.map(item => {
    const meaning = JSON.stringify([item.word, item.definition, item.example]);
    const occurrence = occurrences.get(meaning) ?? 0;
    occurrences.set(meaning, occurrence + 1);
    return { key: meaning + occurrence, item };
  });
}

function PublishedWords({ collection, words, startedOnly, close, login }: Props) {
  const language = useInterfaceLanguage();
  const { common, ui, features } = getInterfaceCatalog(language);
  const mobile = useLibraryMobile();
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [learning, setLearning] = useState(startedOnly);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<string>();
  const rows = React.useMemo(() => publicationRows(words), [words]);
  const term = query.trim().toLowerCase();
  const matches = (text?: string | null) => text?.toLowerCase().includes(term);
  const visible = rows.filter(({item}) => (!learning || item.started) &&
    (!term || matches(item.word) || matches(item.definition) || matches(item.example)));
  // Read only the current publication, even when a refresh withdraws a meaning.
  const selected = visible.find(row => row.key === selection)?.item;
  useEffect(() => {
    if (!selection || selected) return;
    setSelection(undefined);
    opener.current = null;
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, [selection, selected]);
  const dismiss = () => {
    setSelection(undefined);
    opener.current?.focus({ preventScroll: true });
  };
  useBackLayer(!mobile && Boolean(selected), dismiss, 1);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (pane.current) pane.current.scrollTop = 0; }, [term, learning]);

  const clear = () => {
    setQuery("");
    setSelection(undefined);
    search.current?.focus();
  };
  const progress = formatMessage(features.trainingCollections.cover.startedProgress,
    { started: collection.started, total: collection.count });
  const emptyProgress = learning && !collection.started && !term;
  const detail = selected && <div className="space-y-4 p-5 [overflow-wrap:anywhere]">
    <DetailHeading word={selected.word} language={collection.language}>
      <IconAction label={common.close} className="h-11 w-11" onClick={dismiss}><X size={20}/></IconAction>
    </DetailHeading>
    <ProductionArticleReading>
      <ArticleContentNode interfaceLanguage={language} contentLanguage={collection.language}
        sourceOnly lead node={{ contentNodeId: "definition", kind: "definition", text: selected.definition,
          parentContentNodeId: null, children: [] }}/>
      {selected.example && <ArticleMeaningDetails interfaceLanguage={language} contentLanguage={collection.language}
        definition={null} details={[{ contentNodeId: "example", kind: "example", text: selected.example,
          parentContentNodeId: null, children: [] }]}/>}
    </ProductionArticleReading>
  </div>;

  return <section className={workspace.workspace} onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || (selected && mobile)) return;
    event.preventDefault();
    if (selected) dismiss();
    else if (query) clear();
    else close();
  }}>
    <header className="mb-3 flex items-center gap-2">
      <IconAction label={ui.trainingSession.back} className="h-11 w-11" onClick={close}>
        <ArrowLeft size={20} className="rtl:rotate-180"/>
      </IconAction>
      <h1 ref={title} tabIndex={-1} dir="auto" lang={collection.language}
        className="min-w-0 flex-1 text-[length:var(--practice-text-body-lg)] font-medium [overflow-wrap:anywhere]">
        {collection.title}
      </h1>
      {collection.started > 0 && <div className="max-w-[45%]">
        <ActionButton onClick={login}>{features.guestCollection.save}</ActionButton>
      </div>}
    </header>
    <div className={workspace.columns} data-detail-open={Boolean(selected) && !mobile}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className={`${workspace.toolbar} space-y-3`}>
          <SearchField>
            <input ref={search} autoComplete="off" autoCapitalize="none" spellCheck={false}
              aria-label={ui.library.search} placeholder={ui.library.searchPlaceholder}
              value={query} onChange={event => { setQuery(event.currentTarget.value); setSelection(undefined); }}/>
            {query && <IconAction className={`${workspace.clearSearch} !absolute`} label={ui.library.clearSearch}
              onClick={clear}><X size={16}/></IconAction>}
          </SearchField>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl standard label={ui.library.filters}>
              {[false, true].map(value => <button key={String(value)} type="button" aria-pressed={learning === value}
                onClick={() => { setLearning(value); setSelection(undefined); }}>
                {value ? features.wordProgress.map.learning : features.vocabularySelection.allWords}
              </button>)}
            </SegmentedControl>
            {!emptyProgress && <span className={workspace.scope} role="status">
              {term ? formatMessage(ui.librarySearch.foundCount, {count:visible.length}) : progress}
            </span>}
          </div>
        </div>
        <div className={workspace.results} ref={pane}>
          {!visible.length ? <div className={workspace.empty}>
            <p className={workspace.emptyTitle} role="status">{emptyProgress ? progress : ui.librarySearch.empty}</p>
          </div> : <LibraryResultList language={language} appearance="plain" listing="preview" entrySelection>
            {visible.map(({item, key}) => <button type="button" key={key} className={results.row}
              aria-pressed={key === selection} aria-haspopup={mobile ? "dialog" : undefined}
              onClick={event => {
                opener.current = event.currentTarget;
                setSelection(key === selection ? undefined : key);
              }}>
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className={results.word} lang={collection.language} dir="auto"><WordIdentity headword={item.word}/></span>
                {item.started && <span className={results.metadata}><span className={results.badge}>
                  {features.wordProgress.map.learning}
                </span></span>}
              </span>
              <span className={`${results.preview} [overflow-wrap:anywhere]`} lang={collection.language} dir="auto">
                {term && !matches(item.word) && !matches(item.definition) ? item.example : item.definition}
              </span>
            </button>)}
          </LibraryResultList>}
        </div>
      </div>
      {selected && (mobile
        ? <DialogSurface className={overlays.dialog} aria-label={selected.word} onDismiss={dismiss}>{detail}</DialogSurface>
        : <aside className={workspace.results} aria-label={selected.word} aria-live="polite">{detail}</aside>)}
    </div>
  </section>;
}
