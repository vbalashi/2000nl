"use client";

import {isBackLayerEvent, runAfterBackLayers} from "./useBackLayer";
import {GamesEnabled} from "./WordGamesContext";
import {useContext, useCallback, useEffect, useRef, useState} from "react";
import type {GameSection, RoundExitGuard, WordGamesSource, WordGamesAccess} from "./WordGamesContext";
import {appDestinationUrl, parseAppDestination, type AppDestination} from "./appDestination";

type Entry = {destination: AppDestination; userId: string; source?: WordGamesSource; section?: GameSection};

function pushSection(section: GameSection) {
  // Retain the shell position so Back traverses Games before the underlying tab.
  const {__backLayer: _layer, ...state} = window.history.state ?? {};
  window.history.pushState({...state, gamesSection: section}, "", location.href);
}

function pushGames(destination: AppDestination) {
  // Keep the underlying destination mounted, including any Library selection.
  const url = new URL(appDestinationUrl(location.href, destination), location.origin);
  url.hash = "games";
  const position = window.history.state?.__2000nlAppPosition;
  window.history.pushState({__2000nlAppPosition: position, wordGames: true}, "", url.href);
}

export function useWordGames(userId: string, destination: AppDestination, navigate: (next: AppDestination) => void, available: boolean) {
  const configured = useContext(GamesEnabled);
  const enabled = available && configured;
  const [entry, setEntry] = useState<Entry | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pending, setPending] = useState(false);
  const [visit, setVisit] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const closing = useRef(false);
  const exitGuard = useRef<RoundExitGuard | null>(null);
  const guardRoundExit = useCallback((guard: RoundExitGuard) => {
    exitGuard.current = guard;
    return () => { if (exitGuard.current === guard) exitGuard.current = null; };
  }, []);
  const active = enabled && !!entry && entry.userId === userId && entry.destination === destination;
  const dismiss = useCallback(() => {
    closing.current = false;
    setEntry(null);
    setPlaying(false);
    setPending(false);
    const target = opener.current;
    opener.current = null;
    if (target) requestAnimationFrame(() => target.focus({preventScroll: true}));
  }, []);

  useEffect(() => {
    if (!enabled) { if (entry) dismiss(); return; }
    if (entry && !active) { dismiss(); return; }
    const restore = (event?: PopStateEvent) => {
      if (event && isBackLayerEvent(event)) return;
      if (location.hash === "#games") {
        const origin = parseAppDestination(new URL(location.href).searchParams.get("destination"));
        const page = window.history.state?.gamesSection;
        const section = page === "sets" || page === "stories" ? page : undefined;
        if (active && entry.section && !section && (pending || exitGuard.current)) {
          pushSection(entry.section);
          if (!pending) exitGuard.current?.(() => {
            exitGuard.current = null;
            runAfterBackLayers(() => window.history.back());
          });
          return;
        }
        closing.current = false;
        setEntry({destination: origin, userId, section});
      } else if (active) {
        if (pending) pushGames(destination);
        else if (!closing.current && exitGuard.current) {
          // Restore the games entry while the learner decides whether to lose their draft.
          pushGames(destination);
          exitGuard.current(() => {
            closing.current = true;
            runAfterBackLayers(() => window.history.back());
          });
        } else dismiss();
      }
    };
    if (!entry && location.hash === "#games") restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [enabled, active, userId, destination, entry, pending, dismiss]);

  function navigateSection(section: GameSection | null) {
    if (!active || closing.current || pending || entry.source) return;
    if (section) {
      if (entry.section) return;
      pushSection(section);
      setEntry({...entry, section});
    } else if (entry.section) {
      closing.current = true;
      runAfterBackLayers(() => window.history.back());
    }
  }

  function open(source?: WordGamesSource) {
    if (pending || closing.current) return;
    if (active) {
      // A repeated tab press returns to the catalog, without abandoning a live round.
      if (!playing && entry.section) return navigateSection(null);
      if (!playing) {
        setEntry({destination, userId});
        setVisit(value => value + 1);
      }
      return;
    }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushGames(destination);
    setEntry({destination, userId, source});
  }
  function close() {
    if (pending || closing.current) return;
    closing.current = true;
    runAfterBackLayers(closeGames);
  }
  function closeGames() {
    if (window.history.state?.wordGames && location.hash === "#games") {
      window.history.go(entry?.section ? -2 : -1);
    } else {
      const url = new URL(appDestinationUrl(location.href, destination), location.origin);
      url.hash = "";
      const {__backLayer: _layer, gamesSection: _section, ...state} = window.history.state ?? {};
      window.history.replaceState(state, "", url.href);
      dismiss();
    }
  }
  function go(next: AppDestination) {
    if (pending || closing.current) return;
    if (active && exitGuard.current) exitGuard.current(() => navigateFromGames(next));
    else navigateFromGames(next);
  }
  function navigateFromGames(next: AppDestination) {
    if (active) {
      if (next === destination) return close();
      return runAfterBackLayers(() => {
        const {wordGames: _marker, gamesSection: _section, __backLayer: _layer, ...rest} = window.history.state ?? {};
        window.history.replaceState(rest, "", location.pathname + location.search);
        dismiss();
        navigate(next);
      });
    }
    navigate(next);
  }
  const access: WordGamesAccess | null = enabled ? {active, pending, onOpen: open, guardRoundExit, section: entry?.section, navigateSection} : null;
  return {access, active, playing, setPlaying, pending, setPending, visit, close, go, source: entry?.source};
}
