"use client";

import { useBackLayer } from "@/components/navigation/useBackLayer";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Play, BookOpen, ShoppingBasket, HeartPulse, BriefcaseBusiness, House, Landmark, TrainFront, CookingPot, Users, Wallet, GraduationCap, MessagesSquare, Trees, Layers, type LucideIcon } from "lucide-react";
import { CollectionOutline } from "./CollectionOutline";
import { CollectionPane, type CollectionArticleOptions } from "./CollectionPane";
import { IconAction } from "@/components/practice/ui/IconAction";
import { useListSearch } from "@/components/practice/ui/useListSearch";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import type { CollectionPreview } from "@/lib/collectionPreview";
import { formatMessage, formatPluralMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { interfaceFormattingLocale, type InterfaceLanguage } from "@/lib/i18n/registry";
import type { WordListSummary } from "@/lib/types";
import { CatalogFilter } from "./CatalogFilters";
import { catalogCopy } from "./copy";
import { catalogEntries, catalogGroups, filterCatalog, type CatalogEntry, type CatalogMode } from "./model";
import { useCollectionArtwork } from "./useFeaturedCollection";
import s from "./editorialCatalog.module.css";

export { hasEditorialCollections } from "./model";

type Props = CollectionArticleOptions & {
  previewUserId?: string;
  pickRequest?: {pickId: string};
  lists: readonly WordListSummary[];
  language: string;
  locale: InterfaceLanguage;
  onPracticeFeatured?: (preview: CollectionPreview) => void;
  canPracticeFeatured?: (preview: CollectionPreview) => boolean;
  onOpen: (collection: WordListSummary, opener: HTMLButtonElement) => void;
};

type GroupMode = Exclude<CatalogMode, "knm">;

const topicIcons = new Map<string, LucideIcon>([
  ["Winkelen", ShoppingBasket],
  ["Gezondheid", HeartPulse],
  ["Werk", BriefcaseBusiness],
  ["Wonen en huishouden", House],
  ["Overheid en samenleving", Landmark],
  ["Vervoer", TrainFront],
  ["Eten en koken", CookingPot],
  ["Familie en relaties", Users],
  ["Geld", Wallet],
  ["Onderwijs", GraduationCap],
  ["Contact en afspraken", MessagesSquare],
  ["Vrije tijd en natuur", Trees],
]);

function Disclosure({ label, count, expanded, onToggle, children, icon: Icon }: {
  icon: LucideIcon;
  label: string;
  count: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={s.group}>
      <h3>
        <button type="button" className={s.disclosure} aria-controls={id} aria-expanded={expanded} onClick={onToggle}>
          <ChevronDown className={s.disclosureIcon} size={16} aria-hidden />
          <Icon className={s.groupIcon} size={18} aria-hidden />
          <span>{label}</span>
          <span className={s.meta}>{count}</span>
        </button>
      </h3>
      <ul id={id} hidden={!expanded}>{children}</ul>
    </section>
  );
}

function CollectionRow({ collection, language, locale, meta, openLabel, featured, selected, opener, onOpen, onPractice }: {
  collection: WordListSummary;
  language: string;
  locale: InterfaceLanguage;
  meta: string;
  openLabel?: string;
  featured?: CollectionPreview;
  selected?: boolean;
  opener?: React.Ref<HTMLButtonElement>;
  onOpen: Props["onOpen"];
  onPractice?: () => void;
}) {
  const id = useId();
  const copy = catalogCopy(locale);
  const practiceLabel = featured && formatMessage(copy.practiceNamed, { title: featured.title });
  return (
    <li className={s.item}>
      <button type="button" className={s.row} ref={opener}
        aria-pressed={selected}
        aria-label={featured && selected === undefined ? formatMessage(copy.wordsNamed, { title: featured.title }) : undefined}
        aria-describedby={featured && selected === undefined ? id : undefined}
        onClick={event => onOpen(collection, event.currentTarget)}>
        {!featured && selected === undefined && openLabel && <span className="sr-only">{openLabel}</span>}
        <span className={s.thumbnailSlot}>
          <CollectionOutline slug={featured?.slug} />
        </span>
        <span className={s.caption}>
          <bdi lang={language}>{collection.name}</bdi>
          <span id={id} className={s.meta}>{meta}</span>
        </span>
        {!onPractice && <ChevronRight className={`${s.more} rtl:-scale-x-100`} aria-hidden size={16} />}
      </button>
      {onPractice && practiceLabel && (
        <IconAction label={practiceLabel} title={practiceLabel} className={s.play} onClick={onPractice}>
          <Play className={s.playFace} aria-hidden size={15} fill="currentColor" />
        </IconAction>
      )}
    </li>
  );
}

export function EditorialCatalog(props: Props) {
  return <CatalogBrowser key={props.language} {...props} />;
}

function CatalogBrowser({ previewUserId, pickRequest, articleActions, translationLang, lists, language, locale, onOpen, onPracticeFeatured, canPracticeFeatured }: Props) {
  const copy = catalogCopy(locale);
  const formatLocale = interfaceFormattingLocale(locale);
  const artwork = useCollectionArtwork(lists, language);
  // Only the catalog subtitles are Russian. Artwork and practice are language-neutral.
  const subtitles = locale === "ru" ? artwork : undefined;
  const entries = useMemo(() => catalogEntries(lists, language), [lists, language]);
  const [selected, setSelected] = useState<CatalogMode>("topics");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Record<GroupMode, string>>({ topics: "", levels: "" });
  const [disclosures, setDisclosures] = useState<Record<string, boolean>>({});
  const [matchingDisclosures, setMatchingDisclosures] = useState<Record<string, boolean>>({});
  const search = useListSearch({
    label:copy.search, clear:copy.clear, value:query, onChange:updateQuery,
    enabled:entries.length>1, collapsible:Boolean(subtitles?.size),
  });
  const opener = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  // Forward can revisit an article after its pane unmounted on the way
  // back to the catalog. Keep only the selection, never the old article.
  const [article, setArticle] = useState<{scope:string; group:string} | null>(null);
  const hasEntries = entries.length > 0;
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      // A hidden Library tab reports zero. Keep the left column and its scroll position.
      if (entry.contentRect.width > 0) setWide(entry.contentRect.width >= 740);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasEntries]);
  const split = wide && Boolean(previewUserId);

  const modes: CatalogMode[] = [];
  if (entries.some(entry => entry.topic !== null)) modes.push("topics", "levels");
  if (entries.some(entry => entry.topic === null)) modes.push("knm");
  const mode = modes.includes(selected) ? selected : modes[0];
  const compact = entries.length === 1;
  const filterMode = mode === "topics" ? "levels" : "topics";
  const filterOptions = mode === "knm" ? [] : catalogGroups(entries.filter(entry => entry.topic !== null), filterMode, formatLocale, copy.topicLabel);
  const filter = !compact && mode !== "knm" && filterOptions.some(option => option.key === filters[mode]) ? filters[mode] : "";
  const visible = filterCatalog(entries, mode, compact ? "" : query, copy.topicLabel, subtitles)
    .filter(entry => !filter || (mode === "topics" ? entry.badge : entry.topic) === filter);
  const groups = mode === "knm" || compact ? [] : catalogGroups(visible, mode, formatLocale, copy.topicLabel);
  const numbers = new Intl.NumberFormat(formatLocale);
  const count = (value: number) => `${copy.collections} ${numbers.format(value)}`;
  const searchCopy = getInterfaceCatalog(locale).ui.librarySearch;
  const narrowed = Boolean(query.trim() || filter);

  const expandedGroups = groups.filter((group, index) => {
    const key = mode + ":" + group.key;
    return narrowed ? matchingDisclosures[key] ?? true : disclosures[key] ?? index === 0;
  });
  const choices = groups.length ? expandedGroups.flatMap(group => group.rows) : visible;
  const current = choices.find(row => row.collection.id === selectedId) ?? (split ? choices[0] : undefined);
  const showingPreview = Boolean(previewUserId && current && !split);
  const scope = JSON.stringify([previewUserId, language, current?.collection.id, current?.collection.available_item_count]);
  useLayoutEffect(() => {
    if (article && article.scope !== scope) setArticle(null);
  }, [scope, article]);

  useBackLayer(Boolean(previewUserId && !showingPreview && search.expanded), search.close);
  useBackLayer(showingPreview, backToCatalog, -1, () => setSelectedId(current?.collection.id));
  const handledPick = useRef<Props["pickRequest"]>();
  useLayoutEffect(() => {
    if (!pickRequest || handledPick.current === pickRequest) return;
    const target = entries.find(entry => entry.collection.id === pickRequest.pickId);
    if (!target) return;
    handledPick.current = pickRequest;
    // Keep filters and scroll when returning to the same selection. A restored
    // session may instead need a different section or a collapsed group.
    if (current === target && selectedId === pickRequest.pickId) return;
    setSelectedId(pickRequest.pickId);
    setSelected(target.topic === null ? "knm" : "topics");
    setQuery("");
    setMatchingDisclosures({});
    if (target.topic !== null) {
      setFilters(current => ({ ...current, topics: "" }));
      setDisclosures(current => ({ ...current, ["topics:" + target.topic]: true }));
    }
  }, [pickRequest, entries, selectedId, current]);

  if (!entries.length) return null;
  const practice = current && artwork.get(current.collection.id);

  function backToCatalog() {
    const button = opener.current;
    setSelectedId(undefined);
    requestAnimationFrame(() => button?.focus({preventScroll:true}));
  }

  function updateQuery(value: string) {
    setQuery(value);
    setMatchingDisclosures({});
  }

  function renderRow(entry: CatalogEntry) {
    const { collection, badge, topic } = entry;
    const available = collection.available_item_count;
    const quantity = available ?? collection.item_count;
    const featured = artwork.get(collection.id);
    const meaningCount = featured
      ? formatPluralMessage(locale, featured.count, {
        zero: searchCopy.meaningCountZero, one: searchCopy.meaningCountOne,
        two: searchCopy.meaningCountTwo, few: searchCopy.meaningCountFew,
        many: searchCopy.meaningCountMany, other: searchCopy.meaningCountOther,
      })
      : quantity == null ? "" : `${available != null ? copy.available : copy.meanings} ${numbers.format(quantity)}`;
    const detail = mode === "levels" && topic ? copy.topicLabel(topic) : badge;
    const canPractice = featured && onPracticeFeatured && canPracticeFeatured?.(featured) !== false;
    return (
      <CollectionRow key={collection.id} collection={collection} language={language} locale={locale} featured={featured}
        openLabel={previewUserId ? undefined : copy.open} onOpen={previewUserId ? () => setSelectedId(collection.id) : onOpen} meta={meaningCount ? `${detail} · ${meaningCount}` : detail}
        selected={split ? current === entry : undefined} opener={current === entry ? opener : undefined}
        onPractice={canPractice ? () => onPracticeFeatured(featured) : undefined} />
    );
  }

  return (
    <div className={s.browser} ref={root} data-split={split || undefined}>
    <section className={s.catalog} aria-label={copy.title} aria-hidden={showingPreview || undefined}
      ref={node => { node?.toggleAttribute("inert", showingPreview); }}>
      {!compact && <header className={s.header}>
        {!compact && modes.length > 1 && (
          <SegmentedControl standard label={copy.title}>
            {modes.map(option => (
              <button type="button" key={option} aria-pressed={option === mode}
                onClick={() => {
                  if ((option === "knm") !== (mode === "knm")) updateQuery("");
                  setSelected(option);
                }}>
                {copy[option]}
              </button>
            ))}
          </SegmentedControl>
        )}
        <div className={s.toolbar}>
          {mode !== "knm" && filterOptions.length > 1 && (
            <CatalogFilter key={mode} locale={locale} dimension={filterMode} value={filter}
              options={filterOptions} onChange={value => {
                setFilters(current => ({ ...current, [mode]: value }));
                setMatchingDisclosures({});
              }} />
          )}
          {search.toggle}
        </div>
      </header>}
      {search.field}
      {!compact && (
        <p className={visible.length ? "sr-only" : s.meta} role="status">
          {visible.length ? count(visible.length) : copy.empty}
        </p>
      )}
      <div className={s.results}>
        {(mode === "knm" || compact) ? <ul>{visible.map(renderRow)}</ul> : groups.map(group => {
          const key = `${mode}:${group.key}`;
          const expanded = expandedGroups.includes(group);
          return (
            <Disclosure key={key} icon={mode === "topics" ? topicIcons.get(group.key) ?? BookOpen : Layers} label={group.label} count={count(group.rows.length)} expanded={expanded}
              onToggle={() => {
                const setExpanded = narrowed ? setMatchingDisclosures : setDisclosures;
                setExpanded(current => ({ ...current, [key]: !expanded }));
              }}>
              {group.rows.map(renderRow)}
            </Disclosure>
          );
        })}
      </div>
      {!compact && mode !== "knm" && visible.length > 0 && <p className={s.meta}>{copy.estimate}</p>}
    </section>
    {current && previewUserId && (
      <CollectionPane key={scope}
        selected={article?.scope === scope ? article.group : null}
        onSelect={group => setArticle(group ? {scope, group} : null)}
        userId={previewUserId} language={language} entry={current} locale={locale} art={artwork.get(current.collection.id)}
        articleActions={articleActions} translationLang={translationLang}
        onPractice={practice && onPracticeFeatured && canPracticeFeatured?.(practice) !== false
          ? () => onPracticeFeatured(practice) : undefined}
        onBack={split ? undefined : backToCatalog}
        onOpen={button => onOpen(current.collection, opener.current ?? button)} />
    )}
    </div>
  );
}
