"use client";

import { useId, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { IconAction } from "@/components/practice/ui/IconAction";
import { SearchField } from "@/components/practice/ui/SearchField";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { interfaceFormattingLocale, type InterfaceLanguage } from "@/lib/i18n/registry";
import type { WordListSummary } from "@/lib/types";
import { catalogCopy } from "./copy";
import {
  catalogEntries, catalogGroups, filterCatalog,
  type CatalogEntry, type CatalogMode,
} from "./model";
import s from "./editorialCatalog.module.css";

export { hasEditorialCollections } from "./model";

type Props = {
  lists: readonly WordListSummary[];
  language: string;
  locale: InterfaceLanguage;
  onOpen: (collection: WordListSummary, opener: HTMLButtonElement) => void;
};

function Disclosure({ label, count, initialOpen, children }: {
  label: string;
  count: string;
  initialOpen: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(initialOpen);
  return (
    <section className={s.group}>
      <h3>
        <button type="button" className={s.disclosure} aria-controls={id}
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={16} aria-hidden /> :
            <ChevronRight className="rtl:-scale-x-100" size={16} aria-hidden />}
          <span>{label}</span>
          <span className={s.count}>{count}</span>
        </button>
      </h3>
      <ul id={id} hidden={!expanded}>{children}</ul>
    </section>
  );
}

export function EditorialCatalog(props: Props) {
  return <CatalogBrowser key={props.language} {...props} />;
}

function CatalogBrowser({ lists, language, locale, onOpen }: Props) {
  const copy = catalogCopy(locale);
  const formatLocale = interfaceFormattingLocale(locale);
  const [selected, setSelected] = useState<CatalogMode>("topics");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const entries = useMemo(() => catalogEntries(lists, language), [lists, language]);
  if (!entries.length) return null;

  const modes: CatalogMode[] = [];
  if (entries.some(entry => entry.topic !== null)) modes.push("topics", "levels");
  if (entries.some(entry => entry.topic === null)) modes.push("knm");
  const mode = modes.includes(selected) ? selected : modes[0];
  const visible = filterCatalog(entries, mode, query, copy.topicLabel);
  const numbers = new Intl.NumberFormat(formatLocale);
  const count = (value: number) => `${copy.collections} ${numbers.format(value)}`;
  const clear = () => {
    setQuery("");
    input.current?.focus();
  };

  function renderRow({ collection, badge, topic }: CatalogEntry) {
    const { available_item_count: available, item_count: total } = collection;
    const quantity = available ?? total;
    return (
      <li key={collection.id}>
        <button className={s.row} type="button" onClick={event => onOpen(collection, event.currentTarget)}>
          <span className="sr-only">{copy.open}</span>
          <bdi className={s.badge}>{badge}</bdi>
          <span className={s.name}>
            <bdi lang={language}>{collection.name}</bdi>
            {mode === "levels" && topic && <span className={s.meta}>{copy.topicLabel(topic)}</span>}
          </span>
          {quantity != null && (
            <span className={s.quantity}>
              {available != null ? copy.available : copy.meanings} {numbers.format(quantity)}
            </span>
          )}
          <ChevronRight className="rtl:-scale-x-100" aria-hidden size={16} />
        </button>
      </li>
    );
  }

  return (
    <section className={s.catalog} aria-label={copy.title}>
      <header className={s.header}>
        <h2>{copy.title}</h2>
        <span className={s.meta} role="status">{visible.length ? count(visible.length) : copy.empty}</span>
        {modes.length > 1 && (
          <SegmentedControl standard label={copy.title}>
            {modes.map(option => (
              <button type="button" key={option} aria-pressed={option === mode}
                onClick={() => {
                  if ((option === "knm") !== (mode === "knm")) setQuery("");
                  setSelected(option);
                }}>
                {copy[option]}
              </button>
            ))}
          </SegmentedControl>
        )}
      </header>
      <SearchField className={s.search}>
        <input ref={input} role="searchbox" value={query} maxLength={200}
          aria-label={copy.search} placeholder={copy.search}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && query && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              clear();
            }
          }}
        />
        {query && (
          <IconAction label={copy.clear} className={s.clear} onClick={clear}>
            <X size={16} aria-hidden />
          </IconAction>
        )}
      </SearchField>
      {mode !== "knm" && <p className={s.meta}>{copy.estimate}</p>}
      <div className={s.results} key={`${mode}:${query.trim()}`}>
        {mode === "knm" ? (
          <ul>{visible.map(renderRow)}</ul>
        ) : catalogGroups(visible, mode, formatLocale, copy.topicLabel).map((group, index) => (
          <Disclosure key={group.key} label={group.label} count={count(group.rows.length)}
            initialOpen={index === 0 || Boolean(query.trim())}>
            {group.rows.map(renderRow)}
          </Disclosure>
        ))}
      </div>
    </section>
  );
}
