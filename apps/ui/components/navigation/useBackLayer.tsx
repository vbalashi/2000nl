"use client";

import React, {createContext, useContext, useLayoutEffect, useRef} from "react";
import {listenForStandaloneBack} from "./standaloneBack";
import {flushSync} from "react-dom";

const Visible = createContext(true);

/** Mounted tabs retain their drafts, but only the foreground tab owns Back. */
export function BackLayerScope({enabled, children}: {enabled: boolean; children: React.ReactNode}) {
  const parent = useContext(Visible);
  return <Visible.Provider value={parent && enabled}>{children}</Visible.Provider>;
}

export function useBackLayerVisible() {
  return useContext(Visible);
}

type Layer = {back: () => void; priority: number; forward?: () => void; hiddenSteps?: number};
// Only opt-in browsing steps can be restored. Never replay a command, editor
// or confirmation. Like drafts, these callbacks live only in this document.
const forwardSteps = new Map<number, () => void>();
let canVisitNextRoute: (() => boolean) | undefined;

/** When switching tabs, reserve the history slots of that tab's retained
 * details. The hidden pane must not own Back, but losing its depth would
 * replace the Forward entry as soon as the user returns to the pane. */
export function retainedDetailCount() {
  return [...stack, ...joining].filter(layer => layer.forward && layer.hiddenSteps === undefined).length;
}
const stack: Layer[] = [];
const joining = new Set<Layer>();
const consumed = new WeakSet<PopStateEvent>();
let queued = false;
let events: AbortController | undefined;
// A hot replacement must not leave the old capture listener consuming Back.
if (process.env.NODE_ENV === "development" && typeof module !== "undefined") {
  const {hot} = module as {hot?: {dispose: (clean: () => void) => void}};
  hot?.dispose(() => events?.abort());
}
let navigating: (() => void) | undefined;
let retreating = false;
let depth = 0;
let route = "";

export function isBackLayerEvent(event: PopStateEvent) {
  return consumed.has(event);
}

function marker() {
  const value = history.state?.__backLayer;
  return Number.isSafeInteger(value) && value > 0 && value < history.length ? value : 0;
}

// A reload restores history.state but not the React components. Listen even
// when no dialog has mounted yet, including on an initial deep link.
function listen() {
  if (events) return;
  events = new AbortController();
  window.addEventListener("popstate", onPop, {capture: true, signal: events.signal});
  listenForStandaloneBack(events.signal, () => forwardSteps.has(depth + 1) || Boolean(canVisitNextRoute?.()));
}

export function useBackLayerHistory(canForward?: () => boolean) {
  useLayoutEffect(() => {
    listen();
    canVisitNextRoute = canForward;
    if (marker()) schedule();
    return () => {
      canVisitNextRoute = undefined;
      forwardSteps.clear();
    };
  }, [canForward]);
}

function schedule() {
  if (queued) return;
  queued = true;
  queueMicrotask(reconcile);
}

// Keep only a depth in history. Drafts, dialog contents and callbacks stay in
// memory. Batch mounts so StrictMode replays and menu → dialog swaps don't
// create a spurious trip back through the browser history.
function reconcile() {
  queued = false;
  if (events?.signal.aborted) return;
  listen();
  stack.push(...Array.from(joining).sort((a,b) => a.priority - b.priority));
  joining.clear();
  if (retreating) {
    // A different pushState can supersede an asynchronous browser traversal.
    if (route === location.href && marker() === depth) return;
    retreating = false;
    navigating = undefined;
  }
  if (route !== location.href || navigating) forwardSteps.clear();
  route = location.href;
  depth = marker();
  const wanted = navigating ? 0 : stack.reduce((n, layer) => n + 1 + (layer.hiddenSteps ?? 0), 0);
  if (depth > wanted) {
    retreating = true;
    history.go(wanted - depth);
    return;
  }
  if (navigating) {
    const navigate = navigating;
    navigating = undefined;
    navigate();
    return;
  }
  if (depth < wanted) forwardSteps.clear();
  while (depth < wanted) {
    history.pushState({...history.state, __backLayer: depth + 1}, "", location.href);
    depth++;
  }
}

/** A mounted browsing trail can stay behind a new destination. Draining
 * it would force Back to recreate its entries, deleting the Forward route.
 * Always drain ephemeral layers, including dialogs and pending actions. */
export function canRetainBrowseTrail() {
  return !navigating && !retreating && !joining.size && marker() > 0 &&
    route === location.href && stack.length > 0 && stack.every(layer => layer.forward);
}

/** Drain ephemeral entries before changing URL, never after pushing the route. */
export function runAfterBackLayers(navigate: () => void) {
  if (navigating) return;
  if (!retreating && !marker()) {
    navigate();
    return;
  }
  navigating = navigate;
  schedule();
}

/** Update the base URL while keeping a session or other surviving layer. */
export function replaceBackLayerRoute(replace: () => void) {
  runAfterBackLayers(() => {
    replace();
    schedule();
  });
}

function onPop(event: PopStateEvent) {
  const previous = depth;
  depth = marker();
  const sameRoute = route === location.href;
  route = location.href;
  if (retreating) {
    retreating = false;
    if (sameRoute) consumed.add(event);
    else navigating = undefined;
    schedule();
    return;
  }
  if (!sameRoute) forwardSteps.clear();
  if (!sameRoute || (!previous && !depth)) return;
  consumed.add(event);
  if (depth < previous) {
    const top = stack.at(-1);
    // Let synchronous close/unmount settle before deciding whether a guarded
    // action (or another wizard step) still needs an entry.
    if (top?.forward && previous === depth + 1) forwardSteps.set(previous, top.forward);
    else forwardSteps.clear();
    if (top) flushSync(top.back);
  } else if (depth === previous + 1) {
    const restore = forwardSteps.get(depth);
    forwardSteps.delete(depth);
    if (restore) flushSync(restore);
  }
  schedule();
}

/** One active layer per dismissible surface. Priority breaks same-commit ties. */
export function useBackLayer(active: boolean, onBack: () => void, priority = 0, onForward?: () => void, hiddenSteps?: number) {
  const enabled = useBackLayerVisible() && active;
  const latest = useRef({onBack, onForward, hiddenSteps});
  const own = useRef<Layer>();
  useLayoutEffect(() => {
    latest.current = {onBack, onForward, hiddenSteps};
    if (own.current) {
      own.current.forward = onForward;
      if (own.current.hiddenSteps !== hiddenSteps) {
        own.current.hiddenSteps = hiddenSteps;
        schedule();
      }
    }
  });
  useLayoutEffect(() => {
    if (!enabled) return;
    listen();
    const layer: Layer = {
      back: () => latest.current.onBack(), priority,
      forward:latest.current.onForward, hiddenSteps:latest.current.hiddenSteps,
    };
    own.current = layer;
    joining.add(layer);
    schedule();
    return () => {
      own.current = undefined;
      joining.delete(layer);
      const index = stack.indexOf(layer);
      if (index >= 0) stack.splice(index, 1);
      schedule();
    };
  }, [enabled, priority]);

  // A platform close request can reach the native dialog while its own
  // non-native child (e.g. a search panel) is still on top.
  return () => {
    const top = stack.at(-1);
    if (!own.current || !top || top === own.current) return false;
    top.back();
    return true;
  };
}
