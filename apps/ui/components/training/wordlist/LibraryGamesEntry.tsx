"use client";

import React, { useContext, useLayoutEffect, useRef, useState } from "react";
import { Gamepad2, Play } from "lucide-react";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import launch from "@/components/practice/ui/launchAction.module.css";
import styles from "./LibraryGamesEntry.module.css";
import type { LibraryHeadwordGroupResult } from "./libraryHeadwordGroupResults";
import type { GameArticle, GameSelection } from "./libraryGameSelection";
import en from "./libraryGames.en.json";
import ru from "./libraryGames.ru.json";

type Collection = { id: string; name: string };

export function LibraryGamesBar({ children, action, onSelect, locale, train }: {
  children: React.ReactNode;
  action?: React.ReactNode;
  train?: { label: string; onClick: () => void; disabled: boolean };
  onSelect?: () => void;
  locale: string;
}) {
  const games = useContext(WordGamesContext);

  const copy = locale === "ru" ? ru : en;
  return <div className={styles.actions}>
    {children}
    {games && (action || (onSelect && <button className={launch.secondary} type="button" disabled={games.active} onClick={onSelect}>
      <Gamepad2 size={16} aria-hidden="true"/>{copy.choose}
    </button>))}
    {train && <button type="button" data-train className={launch.primary} disabled={train.disabled || games?.active} onClick={train.onClick}>
      <Play size={16} fill="currentColor" aria-hidden="true"/>{train.label}
    </button>}
  </div>;
}

export function CollectionGamesEntry({ locale, collection, disabled, closeDetails, label }: {
  locale: string;
  collection: Collection;
  label?: string;
  disabled?: boolean;
  closeDetails?: () => void;
}) {
  const games = useContext(WordGamesContext);
  if (!games) return null;
  const copy = locale === "ru" ? ru : en;
  const Button = closeDetails ? ActionButton : "button";
  return <Button type="button" className={closeDetails ? undefined : launch.secondary} aria-label={label ?? copy.collection} disabled={disabled || games.active}
    onClick={event => {
      // A native mobile dialog would otherwise keep the game behind its backdrop.
      if (event.currentTarget.closest("dialog")) closeDetails?.();
      games.onOpen({ kind: "collection", id: collection.id, name: collection.name });
    }}>
    <Gamepad2 size={16} aria-hidden="true"/>{label ?? (closeDetails ? copy.play : copy.collection)}
  </Button>;
}

export function SelectionGamesEntry({ userId, locale, selection, rows, total, ready, label }: {
  userId: string;
  locale: string;
  selection: GameSelection;
  rows: readonly Pick<LibraryHeadwordGroupResult, "headwordGroupId" | "headword" | "matchingSenseIds">[];
  total: number | null;
  ready: boolean;
  label?: string;
}) {
  const games = useContext(WordGamesContext);
  const known = useRef(new Map<string, GameArticle>());
  const pending = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const enabled = games && !games.active;
  // This component is keyed by account and search scope. Keep explicitly checked
  // articles when paging; never keep an unselected word from an earlier page.
  useLayoutEffect(() => {
    if (!enabled) return;
    const selected = new Set(selection.groups);
    for (const id of known.current.keys()) {
      if (selection.all || !selected.has(id)) known.current.delete(id);
    }
    for (const row of rows) {
      if (selection.all || selected.has(row.headwordGroupId)) {
        known.current.set(row.headwordGroupId, { word: row.headword, entryIds: row.matchingSenseIds });
      }
    }
  }, [enabled, selection, rows]);

  useLayoutEffect(() => {
    setStatus("idle");
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [userId, selection, total, enabled, ready]);

  if (!enabled || !ready) return null;
  const empty = selection.all ? (total ?? 0) <= selection.groups.length : !selection.groups.length;
  const copy = locale === "ru" ? ru : en;
  async function play() {
    if (!games || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setStatus("loading");
    try {
      const { collectGameSelection } = await import("./libraryGameSelection");
      const source = await collectGameSelection(userId, selection, total, known.current, request.signal);
      if (!request.signal.aborted) {
        setStatus("idle");
        games.onOpen(source);
      }
    } catch {
      if (!request.signal.aborted) setStatus("failed");
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }
  return <>
    <button type="button" className={launch.secondary} disabled={empty || status === "loading"} onClick={play}>
      <Gamepad2 size={16} aria-hidden="true"/>{status === "loading" ? copy.loading : label ?? copy.selection}
    </button>
    {status === "failed" && <p role="alert" className="text-sm">{copy.failed}</p>}
  </>;
}
