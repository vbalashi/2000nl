"use client";

import React from "react";

export type WordGamesSource =
  | { kind: "collection"; id: string; name: string }
  | { kind: "selection"; articleIds: string[]; entryIds: string[]; words: string[] };

export type RoundExitGuard = (leave: () => void) => void;

export type WordGamesAccess = {
  onOpen: (source?: WordGamesSource) => void;
  active: boolean;
  guardRoundExit?: (guard: RoundExitGuard) => () => void;
};

export const GamesEnabled = React.createContext(false);
export function GamesAvailability({enabled, children}: {enabled: boolean; children: React.ReactNode}) {
  return <GamesEnabled.Provider value={enabled}>{children}</GamesEnabled.Provider>;
}

// The host supplies access only for supported training languages. No game state belongs to a training run.
export const WordGamesContext = React.createContext<WordGamesAccess | null>(null);
