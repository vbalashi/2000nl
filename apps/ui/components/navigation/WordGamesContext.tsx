"use client";

import React from "react";
import type { GameSelection } from "@/components/training/wordlist/libraryGameSelection";

export type WordGamesSource =
  | { kind: "collection"; id: string; name: string }
  | { kind: "scope"; selection: GameSelection; total: number }
  | { kind: "topic"; name: string; ids: string[] };

export type RoundExitGuard = (leave: () => void) => void;

export type GameSection = "stories" | "sets";

export type WordGamesAccess = {
  section?: GameSection;
  navigateSection?: (section: GameSection | null) => void;
  onOpen: (source?: WordGamesSource) => void;
  active: boolean;
  pending?: boolean;
  guardRoundExit?: (guard: RoundExitGuard) => () => void;
};

export const GamesEnabled = React.createContext(false);
export function GamesAvailability({enabled, children}: {enabled: boolean; children: React.ReactNode}) {
  return <GamesEnabled.Provider value={enabled}>{children}</GamesEnabled.Provider>;
}

// The host supplies access only for supported training languages. No game state belongs to a training run.
export const WordGamesContext = React.createContext<WordGamesAccess | null>(null);
