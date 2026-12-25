"use client";

import type { CollectionMilestone } from "@/lib/diagnostics/collectionMilestones";
import { createContext, useContext, useEffect, useRef } from "react";

export type Continuation = { resume?:boolean; count?:number; level?:string; art?:string; listId: string; language: string; title: string; slug: string };
export const CollectionContinuation = createContext<Continuation | null>(null);

export function collectionEvent(name: CollectionMilestone, slug?: string) {
  window.dispatchEvent(new CustomEvent("2000nl:collection", { detail: { name, slug } }));
}

export function useCollectionContinuation(ready: boolean, initialSetup: boolean) {
  const source = useContext(CollectionContinuation);
  const recorded = useRef(false);
  useEffect(() => {
    if (!ready || !source || recorded.current) return;
    recorded.current = true;
    collectionEvent(initialSetup ? "initial_setup" : "existing_setup", source.slug);
  }, [source, ready, initialSetup]);
  return source;
}

export function useFirstAccountStep(source: Continuation | null, sessionId: string | null | undefined, count: number) {
  const tracked = useRef(false);
  const firstSession = useRef<string>();
  useEffect(() => {
    if (!source || !sessionId || tracked.current) return;
    firstSession.current ??= sessionId;
    if (sessionId !== firstSession.current || count !== 1) return;
    tracked.current = true;
    collectionEvent("first_account_step", source.slug);
  }, [source, sessionId, count]);
}

export const SelectedCollection = createContext<{
  topic:Continuation; start:()=>void; dismiss:()=>void; blocked?:boolean;
} | null>(null);
