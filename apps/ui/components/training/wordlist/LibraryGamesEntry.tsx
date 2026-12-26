"use client";

import React, { useContext } from "react";
import { Gamepad2, Play } from "lucide-react";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import launch from "@/components/practice/ui/launchAction.module.css";
import workspace from "@/components/practice/library/libraryWorkspace.module.css";
import styles from "./LibraryGamesEntry.module.css";
import type { GameSelection } from "./libraryGameSelection";
import en from "./libraryGames.en.json";
import ru from "./libraryGames.ru.json";

type Collection = { id: string; name: string };

export function LibraryGamesBar({ children, action, train }: {
  children: React.ReactNode;
  action?: React.ReactNode;
  train?: { label: string; onClick: () => void; disabled: boolean };
}) {
  const games = useContext(WordGamesContext);

  return <div className={styles.actions}>
    {children}
    <div className={styles.practiceActions}>
      {games && action}
      {train && <button type="button" className={workspace.personalAdd} disabled={train.disabled || games?.active} onClick={train.onClick}>
        <Play size={16} aria-hidden="true"/>{train.label}
      </button>}
    </div>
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

export function SelectionGamesEntry({ locale, selection, total, ready, label }: {
  locale: string;
  selection: GameSelection;
  total: number | null;
  ready: boolean;
  label?: string;
}) {
  const games = useContext(WordGamesContext);
  if (!games || games.active || !ready) return null;
  const empty = selection.all ? (total ?? 0) <= selection.groups.length : !selection.groups.length;
  const copy = locale === "ru" ? ru : en;
  return <button type="button" className={workspace.personalAdd} disabled={!total || empty}
    onClick={() => total && games.onOpen({ kind: "scope", selection, total })}>
    <Gamepad2 size={16} aria-hidden="true"/>{label ?? copy.selection}
  </button>;
}
