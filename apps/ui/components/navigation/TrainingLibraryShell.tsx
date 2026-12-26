"use client";

import {canRetainBrowseTrail, isBackLayerEvent, runAfterBackLayers, useBackLayerHistory} from "./useBackLayer";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { TrainingScreen } from "@/components/training/TrainingScreen";
import type { TrainingStartupSnapshot } from "@/lib/training/trainingStartupSnapshot";
import {
  appDestinationUrl, progressLocation, type ProgressLocation,
  parseAppDestination,
  type AppDestination,
} from "./appDestination";

export type { AppDestination } from "./appDestination";

const destinationFromLocation = (): AppDestination => {
  if (typeof window === "undefined") return "training";
  return parseAppDestination(
    new URL(window.location.href).searchParams.get("destination"),
  );
};

const HISTORY_POSITION_KEY = "__2000nlAppPosition";

function historyPosition(state: unknown): number | null {
  if (!state || typeof state !== "object") return null;
  const value = (state as Record<string, unknown>)[HISTORY_POSITION_KEY];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function stateAtPosition(position: number) {
  const existing =
    window.history.state && typeof window.history.state === "object"
      ? window.history.state
      : {};
  return { ...existing, [HISTORY_POSITION_KEY]: position };
}

function sameProgressLocation(a: ProgressLocation, b: ProgressLocation) {
  return a.view === b.view && a.goal === b.goal && a.topic === b.topic && a.entry === b.entry;
}

function closesWordRoute(current: ProgressLocation, next: ProgressLocation) {
  if (current.goal !== next.goal || next.entry) return false;
  return (Boolean(current.entry) && current.topic === next.topic) ||
    (Boolean(current.topic) && !next.topic);
}

type Props = {
  invitationCode?:string|null;
  onInvitationConsumed?:()=>void;
  user: User;
  startupSnapshot: TrainingStartupSnapshot;
};

export function TrainingLibraryShell({ user, startupSnapshot, invitationCode, onInvitationConsumed }: Props) {
  const [destination, setDestination] = useState<AppDestination>(
    ()=>invitationCode?"library":destinationFromLocation(),
  );
  const [progress, setProgress] = useState<ProgressLocation>(() =>
    typeof window === "undefined" ? {view:"statistics"} : progressLocation(window.location.href));
  const [navigationBlocked, setNavigationBlocked] = useState(false);
  const historyPositionRef = useRef(0);
  const lastPosition = useRef(0);
  const canForward = useCallback(() => historyPositionRef.current < lastPosition.current, []);
  useBackLayerHistory(canForward);
  const currentUrlRef = useRef(
    typeof window === "undefined" ? "" : window.location.href,
  );

  const changeDestination = useCallback(
    (nextDestination: AppDestination, nextProgress?: ProgressLocation, mode?: "replace") => {
      if (navigationBlocked || (nextDestination === destination && !nextProgress)) return;
      const nextUrl = appDestinationUrl(window.location.href, nextDestination, nextProgress);
      if (new URL(nextUrl, window.location.href).href === window.location.href) {
        // A URL replacement without popstate can leave Library mounted even
        // after a successful launch. Reconcile without adding a history entry.
        currentUrlRef.current = window.location.href;
        if (nextDestination === "statistics") setProgress(progressLocation(window.location.href));
        setDestination(nextDestination);
        return;
      }
      const nested = destination === "statistics" && nextDestination === "statistics" &&
        nextProgress?.view === "words" && progress.view === "words";
      const closing = nested && closesWordRoute(progress, nextProgress);
      const previous = window.history.state?.__wordParent;
      if (mode !== "replace" && closing && typeof previous === "string") {
        const parent = progressLocation(new URL(previous, window.location.href).href);
        if (sameProgressLocation(parent, nextProgress)) {
          window.history.back();
          return;
        }
      }
      if (mode === "replace" || closing) {
        window.history.replaceState({
          ...stateAtPosition(historyPositionRef.current),
          __wordParent: mode === "replace" ? previous : undefined,
        }, "", nextUrl);
      } else {
        const nextPosition = historyPositionRef.current + 1;
        const parent = nested && (nextProgress.entry || nextProgress.topic)
          ? window.location.href : undefined;
        const {__backLayer: _layer, ...state} = stateAtPosition(nextPosition);
        window.history.pushState({ ...state, __wordParent: parent }, "", nextUrl);
        historyPositionRef.current = lastPosition.current = nextPosition;
      }
      currentUrlRef.current = nextUrl;
      if (nextDestination === "statistics") setProgress(progressLocation(window.location.href));
      setDestination(nextDestination);
    },
    [destination, navigationBlocked, progress],
  );

  const requestDestination = useCallback((next: AppDestination, location?: ProgressLocation, mode?: "replace") => {
    if (navigationBlocked || (next === destination && !location)) return;
    if (destination === "library" && next !== destination && !mode && canRetainBrowseTrail()) {
      changeDestination(next, location);
    } else {
      runAfterBackLayers(() => changeDestination(next, location, mode));
    }
  }, [changeDestination, destination, navigationBlocked]);

  const lastInvitation=useRef<string|null>(null);
  useEffect(()=>{if(!invitationCode||lastInvitation.current===invitationCode||navigationBlocked)return;lastInvitation.current=invitationCode;requestDestination('library');},[invitationCode,navigationBlocked,requestDestination]);

  const returnToOrigin = useCallback(() => {
    if (navigationBlocked) return;
    runAfterBackLayers(() => {
      if (historyPositionRef.current > 0) window.history.back();
      else changeDestination("training", undefined, "replace");
    });
  }, [changeDestination, navigationBlocked]);

  useEffect(() => {
    const existingPosition = historyPosition(window.history.state);
    if (existingPosition === null) {
      window.history.replaceState(
        stateAtPosition(0),
        "",
        window.location.href,
      );
      historyPositionRef.current = 0;
    } else {
      historyPositionRef.current = lastPosition.current = existingPosition;
    }

    const rawDestination = new URL(window.location.href).searchParams.get(
      "destination",
    );
    const normalized = parseAppDestination(rawDestination);
    if (rawDestination && normalized === "training") {
      const nextUrl = appDestinationUrl(window.location.href, "training");
      window.history.replaceState(
        stateAtPosition(historyPositionRef.current),
        "",
        nextUrl,
      );
      currentUrlRef.current = nextUrl;
    } else {
      currentUrlRef.current = window.location.href;
    }
  }, []);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (isBackLayerEvent(event)) return;
      const nextDestination = destinationFromLocation();
      const nextPosition = historyPosition(event.state);
      const movedAwayFromCurrentEntry =
        nextPosition === null ||
        nextPosition !== historyPositionRef.current ||
        nextDestination !== destination;
      if (navigationBlocked && movedAwayFromCurrentEntry) {
        if (
          nextPosition !== null &&
          nextPosition !== historyPositionRef.current
        ) {
          window.history.go(historyPositionRef.current - nextPosition);
        } else {
          // Unknown entries (for example a link created outside this shell) are
          // left intact. Add the current destination back on top instead of
          // overwriting the entry the user may want to return to later.
          window.history.pushState(
            stateAtPosition(historyPositionRef.current),
            "",
            currentUrlRef.current,
          );
        }
        return;
      }
      if (nextPosition !== null) historyPositionRef.current = nextPosition;
      currentUrlRef.current = window.location.href;
      if (nextDestination === "statistics") setProgress(progressLocation(window.location.href));
      setDestination(nextDestination);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [destination, navigationBlocked]);

  return (
    <TrainingScreen
      user={user}
      startupSnapshot={startupSnapshot}
      invitationCode={invitationCode}
      onInvitationConsumed={onInvitationConsumed}
      destination={destination}
      progress={progress}
      onRequestDestination={requestDestination}
      onReturnFromHistory={returnToOrigin}
      onExitSettings={returnToOrigin}
      onNavigationBlockedChange={setNavigationBlocked}
      navigationGuardBlocked={navigationBlocked}
    />
  );
}
