"use client";

import { WaitingStars } from "@/components/words/WaitingStars";
import React from "react";
import { formatLibraryCounts } from "@/lib/platform/libraryCountLabel";
import { ArrowLeft, ArrowRight, Check, Folder, LibraryBig } from "lucide-react";
import launch from "@/components/practice/ui/launchAction.module.css";
import bulk from "@/components/training/wordlist/wordsBulk.module.css";
import { getUiMessages } from "@/lib/uiMessages";
import { gameGroupName } from "./dictionaryOptions";
import { gameIcon } from "./gameIcons";
import { toggleGameChoice } from "./pickerPlan";
import { SaveArticles } from "./pickerSave";
import type { GameLibrary, Material } from "./picker";
import type { Language } from "./model";
import type strings from "./en.json";
import en from "./picker.en.json";
import ru from "./picker.ru.json";
import s from "./picker.module.css";

type Option = { id: string; count: number };
type Options = {
  language: Language;
  text: typeof strings;
  options: readonly Option[];
  total: number;
  selected: readonly string[];
  maxTypes?: number;
  onChange: (selection: string[]) => void;
};

export function PickerGames({ language, text: t, options, total, selected, maxTypes, onChange }: Options) {
  const copy = language === "ru" ? ru : en;
  const ids = options.map(({ id }) => id);
  const atLimit = maxTypes !== undefined && selected.length >= maxTypes && ids.length > maxTypes;
  const overlap = options.reduce((sum, option) => sum + option.count, 0) > total;
  const rows = ids.length > 1 ? [{ id: "mix", count: total }, ...options] : options;
  return (
    <section className={s.menu} aria-label={t.exercises}>
      <div className={s.labels}>
        <span>{ids.length > 1 ? copy.choose : t.exercises}</span>
        <span>{t.total}</span>
      </div>
      {atLimit && <p role="status" className={s.overlap}>{copy.typeLimit.replace("{count}", String(maxTypes))}</p>}
      {rows.map(({ id, count }) => {
        const Icon = gameIcon(id);
        const label = id === "mix" ? copy.mix : gameGroupName(id, language, t.groups);
        const checked = ids.length === 1 || (id === "mix" ? !selected.length : selected.includes(id));
        const content = <>
          <span className={s.icon}><Icon size={18} aria-hidden="true" /></span>
          <span>{label}</span>
          <span className={s.number}>{count}</span>
          {checked && <Check className={bulk.mark} size={16} aria-hidden="true" />}
        </>;
        if (ids.length === 1) return <div key={id} className={s.option}>{content}</div>;
        return (
          <button type="button" className={s.option} key={id} aria-pressed={checked}
            disabled={atLimit && !checked && id !== "mix"}
            onClick={() => onChange(id === "mix" ? [] : toggleGameChoice(selected, id, ids))}>
            {content}
          </button>
        );
      })}
      {overlap && <p className={s.overlap}>{copy.overlap}</p>}
    </section>
  );
}

export function ExercisePicker({ library, material, loading, playable, onBack, onStart, userId,
  onLibraryChanged, roundSize, conflict, unavailable, inside, onInside, ...games }: Options & {
  library?: GameLibrary;
  material: Material;
  loading: boolean;
  playable?: ReadonlySet<string>;
  userId: string;
  onLibraryChanged?: () => void;
  onBack: () => void;
  onStart: () => void;
  roundSize: number;
  conflict?: string;
  unavailable?: boolean;
  inside?: boolean;
  onInside?: (inside: boolean) => void;
}) {
  const { language, text: t } = games;
  const copy = language === "ru" ? ru : en;
  const words = material.source === "words";
  const collection = library?.collections.find(row => row.id === material.collections[0]);
  const lookup = new Map(library?.words.map(row => [row.id, row]));
  const selection = words ? material.words.flatMap(id => lookup.get(id) ?? []) : [];
  const missing = words ? selection.length !== material.words.length : !collection;
  const skipped = playable ? selection.filter(row => !playable.has(row.id)) : [];
  const name = (row: typeof selection[number]) => [row.article, row.word].filter(Boolean).join(" ");
  const names = new Map<string, number>();
  for (const row of selection) names.set(name(row), (names.get(name(row)) ?? 0) + 1);
  const summary = selection.map(name);
  const compact = selection.length > 3 || (selection.length > 2 && names.size < selection.length);
  const disabled = !roundSize || loading || !library || missing || !!conflict;
  return (
    <>
      <div className={s.exerciseBody}>
        <div className={s.source}>
          {words ? <LibraryBig size={17} aria-hidden="true" /> : <Folder size={17} aria-hidden="true" />}
          <div>
            {library?.scope ? formatLibraryCounts(language, library.scope.articleCount, library.scope.meaningCount) :
              !words ? collection?.name ?? copy.collection : !selection.length ? t.wordEntry :
              compact ? t.selectedWords + " · " + selection.length :
                names.size === 1 ? selection.map(row => (
                  <p key={row.id} lang="nl">{name(row)}<small>{row.translation}</small></p>
                )) : <span lang="nl">{summary.join(", ")}</span>}
          </div>
        </div>
        {unavailable && <p className={s.note} role="status">{getUiMessages(language).dictionaryGames.unavailable}</p>}
        {onInside && <label className={s.source}>
          <input type="checkbox" checked={inside} onChange={event => onInside(event.target.checked)} />
          {getUiMessages(language).dictionaryGames.inside}
        </label>}
        {loading || !library || missing || !games.options.length ? (
          <p className={s.empty} role="status" aria-label={loading ? t.libraryLoading : undefined}>{loading ? <WaitingStars /> : !library ? t.libraryUnavailable
            : missing ? t.selectionUnavailable : t.empty}</p>
        ) : (
          <PickerGames {...games} />
        )}
        {!!skipped.length && (
          <p className={s.note} role="status">
            {copy.skipped} <span lang="nl">{skipped.slice(0, 3).map(row =>
              (names.get(name(row)) ?? 0) > 1 && row.translation
                ? name(row) + " (" + row.translation.replace(/\.$/, "") + ")" : name(row)
            ).join(", ")}</span>{skipped.length > 3 && " +" + (skipped.length - 3)}
          </p>
        )}
        {conflict && <p className={s.note} role="status">{conflict}</p>}
        {words && !loading && !missing && !!selection.length && (
          <SaveArticles key={JSON.stringify([userId, material.words])} userId={userId} ids={material.words}
            language={language} onLibraryChanged={onLibraryChanged} />
        )}
      </div>
      <footer className={s.launch}>
        <button type="button" className={launch.secondary} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />{t.back}
        </button>
        <button type="button" disabled={disabled} className={launch.primary} onClick={onStart}>
          {t.start}{!disabled && " · " + roundSize}<ArrowRight size={16} aria-hidden="true" />
        </button>
      </footer>
    </>
  );
}
