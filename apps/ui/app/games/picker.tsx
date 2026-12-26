"use client";

import { WaitingStars } from "@/components/words/WaitingStars";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Folder } from "lucide-react";
import { LibraryResultList, LibraryResultRow } from "@/components/practice/library/LibraryResultList";
import { SearchField } from "@/components/practice/ui/SearchField";
import launch from "@/components/practice/ui/launchAction.module.css";
import bulk from "@/components/training/wordlist/wordsBulk.module.css";
import type { Language } from "./model";
import type strings from "./en.json";
import en from "./picker.en.json";
import ru from "./picker.ru.json";
import s from "./picker.module.css";

export type GameLibrary = {
  selection?: import("@/components/training/wordlist/libraryGameSelection").GameSelection & {total: number};
  scope?: import("@/components/training/wordlist/libraryGameSelection").GameScope;
  words: readonly {
    id: string;
    word: string;
    article?: string;
    parts?: string[];
    entryIds: readonly string[];
    collectionEntries: Readonly<Record<string, readonly string[]>>;
    translation?: string;
  }[];
  collections: readonly { id: string; name: string }[];
};

export type MaterialSource = "gameMaterial" | "words" | "collections";

export type Material = {
  source: MaterialSource;
  words: readonly string[];
  collections: readonly string[];
};

// The first read only lists collections. Individual articles load on request.
export const initialMaterial: Material = { source: "collections", words: [], collections: [] };

export function normalizeWord(word: string) {
  return word.trim().normalize("NFC").toLowerCase();
}


const pageSize = 30;

export type PickerPosition = { query: string; limit: number; top: number };

export function MaterialPicker({ library, loading, material, position, onChange, onPosition, onNext, text: t, language, onOpenLibrary }: {
  library?: GameLibrary;
  loading: boolean;
  material: Material;
  onChange: (selection: Material) => void;
  position?: PickerPosition;
  onPosition?: (position: PickerPosition) => void;
  onNext: (position: PickerPosition) => void;
  text: typeof strings;
  language: Language;
  onOpenLibrary?: () => void;
}) {
  const copy = language === "ru" ? ru : en;
  const words = material.source === "words";
  const [query, setQuery] = useState(position?.query ?? "");
  const [limit, setLimit] = useState(position?.limit ?? pageSize);
  const entries = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (loading || !position?.top) return;
    // The parent dialog first needs to enter the top layer and have a layout.
    const frame = requestAnimationFrame(() => {
      if (entries.current) entries.current.scrollTop = position.top;
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, position]);
  const next = () => onNext({ query, limit, top: entries.current?.scrollTop ?? 0 });
  const selected = new Set(material.words);
  const search = normalizeWord(query);
  const hits = useMemo(() => {
    const exact: GameLibrary["words"][number][] = [];
    const others: typeof exact = [];
    for (const row of library?.words ?? []) {
      if (!row.entryIds.length) continue;
      if (!search) others.push(row);
      else if (normalizeWord(row.word) === search) exact.push(row);
      else if (normalizeWord([row.article, row.word, row.translation].filter(Boolean).join(" ")).includes(search)) {
        others.push(row);
      }
    }
    return exact.concat(others);
  }, [library, search]);
  const collections = library?.collections.filter(row => normalizeWord(row.name).includes(search)) ?? [];
  const empty = !library || !(words ? library.words.length : library.collections.length);

  function toggle(id: string) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    onChange({ ...material, words: [...selected] });
  }

  if (loading || empty) return (
    <div className={s.empty}>
      <p role="status" aria-label={loading ? t.libraryLoading : undefined}>{loading ? <WaitingStars /> : !library ? t.libraryUnavailable : words ? t.wordsEmpty : t.collectionsEmpty}</p>
      {!loading && onOpenLibrary && <button className={s.link} type="button" onClick={onOpenLibrary}>{copy.open}</button>}
    </div>
  );

  return (
    <div className={s.picker}>
      {(words || library.collections.length > 4) && (
        <SearchField className={s.search}>
          <input type="search" aria-label={words ? t.filter : t.collectionFilter}
            placeholder={words ? t.filter : t.collectionFilter} value={query} onChange={event => {
              onPosition?.({ query: event.target.value, limit: pageSize, top: 0 });
              setQuery(event.target.value);
              setLimit(pageSize);
            }} />
        </SearchField>
      )}
      <div className={s.entries} key={search} ref={entries}
        onScroll={event => onPosition?.({ query, limit, top: event.currentTarget.scrollTop })}>
        {words ? (
          <LibraryResultList appearance="plain" language={language} listing="preview" entrySelection>
            {hits.slice(0, limit).map(row => (
              <div className={bulk.row} key={row.id}>
                <LibraryResultRow
                  headword={row.word}
                  article={row.article}
                  parts={row.parts ?? []}
                  source=""
                  contentLanguage="nl"
                  language={language}
                  meaningCount={row.entryIds.length}
                  preview={row.translation}
                  selected={selected.has(row.id)}
                  onSelect={() => toggle(row.id)}
                />
                {selected.has(row.id) && <Check className={bulk.mark} size={16} aria-hidden="true" />}
              </div>
            ))}
            {hits.length > limit && (
              <button type="button" className={s.link} onClick={() => {
                onPosition?.({ query, limit: limit + pageSize, top: entries.current?.scrollTop ?? 0 });
                setLimit(limit + pageSize);
              }}>{copy.more}</button>
            )}
          </LibraryResultList>
        ) : collections.map(row => (
          <button type="button" key={row.id} className={s.collection}
            aria-current={material.collections.includes(row.id) || undefined}
            onClick={() => {
              if (!material.collections.includes(row.id)) onChange({ ...material, collections: [row.id] });
              next();
            }}>
            <Folder size={18} aria-hidden="true" />
            <span>{row.name}</span>
            {material.collections.includes(row.id) && <Check size={16} aria-hidden="true" />}
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ))}
        {!(words ? hits.length : collections.length) && <p className={s.empty}>{t.searchEmpty}</p>}
      </div>
      {words && (
        <footer className={s.selectionFooter}>
          <div className={s.selectionCount}>
            <span role="status">{t.selectedWords} · {selected.size}</span>
            <button type="button" className={s.link} disabled={!selected.size}
              onClick={() => onChange({ ...material, words: [] })}>{copy.clear}</button>
          </div>
          <button type="button" className={launch.primary} disabled={!selected.size} onClick={next}>
            {copy.next}<ArrowRight size={16} aria-hidden="true" />
          </button>
        </footer>
      )}
    </div>
  );
}
