import { useEffect, useState } from "react";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import type { DictionaryQuestion } from "./dictionaryQuestions";
import type { GameLibrary } from "./picker";
import { dictionarySource } from "./model";
import type { Progress } from "./progress";

export type DictionaryGames = { entryIds: string[]; questions: DictionaryQuestion[] };

export function useDictionaryGames(userId: string, active: boolean, library?: GameLibrary, entries?: Set<string>) {
  const [response, setResponse] = useState<{body: string; data?: DictionaryGames}>();
  const large = library?.scope ? library.scope.articleCount > 200 || library.scope.meaningCount > 500 : (entries?.size ?? 0) > 500;
  const body = !active || large || (library?.scope && !library.selection) ? undefined : library?.selection ? JSON.stringify(library.selection) :
    entries?.size ? JSON.stringify({entryIds: [...entries]}) : undefined;
  useEffect(() => {
    if (!body) { setResponse(undefined); return; }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    async function read() {
      const headers = await authenticatedJsonHeaders(userId);
      const result = await fetch("/games/dictionary", {method: "POST", cache: "no-store", body, headers, signal});
      if (!result.ok) throw new Error("Missing questions");
      const data: DictionaryGames = await result.json();
      if (!Array.isArray(data?.entryIds) || !Array.isArray(data?.questions)) throw new Error("Invalid questions");
      return data;
    }
    const key = body;
    setResponse(undefined);
    void read().catch(() => undefined).then(data => {
      if (!controller.signal.aborted) setResponse({body: key, data});
    });
    return () => controller.abort();
  }, [body, userId]);
  const loading = !!body && response?.body !== body;
  const data = body && response?.body === body ? response.data : undefined;
  return {data, loading, unavailable: active && (large || (!!body && !loading && !data))};
}

// Rebuild the oldest outstanding dictionary questions on a fresh Games visit.
// Only admit exact question IDs still available with the same wording and key.
export function useDictionaryReview(userId: string, active: boolean, progress: Progress) {
  const sources = new Set<string>();
  if (active) {
    for (const {id} of Object.values(progress.difficult).sort((a, b) => a.at - b.at)) {
      const source = dictionarySource(id);
      if (source) sources.add(source);
      if (sources.size === 100) break;
    }
  }
  const {data} = useDictionaryGames(userId, active, undefined, sources);
  return Object.fromEntries((data?.questions ?? []).filter(q =>
    progress.difficult[q.key]?.id === q.id).map(q => [q.id, q]));
}
