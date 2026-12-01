import {useCallback, useEffect, useState} from "react";
import {supabase} from "@/lib/supabaseClient";
import {useUserEventHints} from "@/lib/events/userEventHints";

export function useLanguageSourceKeys(owner: string, language: string | undefined, expanded: boolean, catalog: "training" | "library") {
  const key = JSON.stringify([owner, language, expanded, catalog]);
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(n => n + 1), []);
  const [result, setResult] = useState<{key: string; keys: Set<string> | null}>();
  useUserEventHints(expanded ? owner : undefined, ["collections.changed", "account.changed"], retry);
  useEffect(() => {
    if (!expanded || !owner || !language) return;
    const controller = new AbortController();
    async function read() {
      try {
        const {data, error} = await supabase.rpc(catalog === "training" ? "training_source_keys_v1" : "library_source_keys_v1", {
          p_language_code: language,
        }).abortSignal(controller.signal);
        if (error || !Array.isArray(data) || !data.every(value => typeof value === "string")) {
          throw new Error("language_source_keys_unavailable");
        }
        if (!controller.signal.aborted) setResult({key, keys: new Set<string>(data)});
      } catch {
        if (!controller.signal.aborted) setResult({key, keys: null});
      }
    }
    void read();
    window.addEventListener("focus", retry);
    return () => { controller.abort(); window.removeEventListener("focus", retry); };
  }, [owner, language, expanded, catalog, key, revision, retry]);
  return {keys: result?.key === key ? result.keys : undefined, retry};
}
