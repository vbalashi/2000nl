"use client";
import { useUserEventHints } from "@/lib/events/userEventHints";
import { useCallback, useEffect, useState } from "react";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import { type CollectionWordScope, parseCollectionCoverage, parseCollectionWords } from "./collectionWords";
export { containsCollectionWord, type CollectionWord } from "./collectionWords";

type Options = CollectionWordScope & { owner: string; enabled?: boolean; revision?: number };

function useCollectionRead<T extends object>(
  { owner, language, id, kind, enabled = true, revision = 0 }: Options,
  view: "summary" | "words",
  parse: (value: unknown, scope: CollectionWordScope) => T | null,
) {
  const [refresh, setRefresh] = useState(0);
  const retry = useCallback(() => setRefresh(n => n + 1), []);
  const path = "/api/library/collection-words?" + new URLSearchParams({ id, kind, language, view });
  const load = useCallback(async (signal: AbortSignal) => {
    const response = await authenticatedAccountRequest(path, owner, { method: "GET", signal });
    if (response.status === 404) return null;
    const result = response.ok ? parse(await response.json(), { id, kind, language }) : null;
    if (!result) throw new Error("invalid_collection_words");
    return result;
  }, [path, owner, parse, id, kind, language]);
  const active = Boolean(owner && language && id);
  const open = enabled && active;
  useUserEventHints(open ? owner : undefined, ["collections.changed"], retry);
  useEffect(() => {
    if (!open) return;
    const onReturn = () => { if (document.visibilityState === "visible") retry(); };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [open, retry]);
  const data = useRetainedAccountRead(path, owner, load, open, refresh + revision);
  if (!active) return { status: "unavailable" } as const;
  if (data.status === "loading") return { status: "loading" } as const;
  if (data.status !== "ready" || data.refreshFailed) return { status: "error", retry } as const;
  if (!data.value) return { status: "unavailable" } as const;
  return { ...data.value, status: "ready", retry, refreshing: data.refreshing } as const;
}

export function useCollectionCoverage(options: Options) {
  return useCollectionRead(options, "summary", parseCollectionCoverage);
}

export function useCollectionWords(options: Options) {
  return useCollectionRead(options, "words", parseCollectionWords);
}
