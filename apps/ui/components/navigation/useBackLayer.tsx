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

type Layer = {back: () => void; priority: number};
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
  listenForStandaloneBack(events.signal);
}

export function useBackLayerHistory() {
  useLayoutEffect(() => {
    listen();
    if (marker()) schedule();
  }, []);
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
  route = location.href;
  depth = marker();
  const wanted = navigating ? 0 : stack.length;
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
  while (depth < wanted) {
    history.pushState({...history.state, __backLayer: depth + 1}, "", location.href);
    depth++;
  }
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
  if (!sameRoute || (!previous && !depth)) return;
  consumed.add(event);
  if (depth < previous) {
    const top = stack.at(-1);
    // Let synchronous close/unmount settle before deciding whether a guarded
    // action (or another wizard step) still needs an entry.
    if (top) flushSync(top.back);
  }
  schedule();
}

/** One active layer per dismissible surface. Priority breaks same-commit ties. */
export function useBackLayer(active: boolean, onBack: () => void, priority = 0) {
  const enabled = useBackLayerVisible() && active;
  const latest = useRef(onBack);
  const own = useRef<Layer>();
  useLayoutEffect(() => { latest.current = onBack; });
  useLayoutEffect(() => {
    if (!enabled) return;
    listen();
    const layer = {back: () => latest.current(), priority};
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
