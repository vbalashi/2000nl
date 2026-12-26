import { useCallback } from "react";
import { parseLibrarySelection } from "@/lib/platform/librarySearchScope";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import { partId } from "@/lib/vocabulary/partsOfSpeech";

// Show a source meaning for both ordinary and translation practice, independently
// of the review queue, learning status, direction and length of a given run.
// Never broaden an unsupported selection to a surrounding dictionary.
export function coverRequest(draft: TrainingSetupDraft, language: string, enabled: string[]) {
  const selection = draft.librarySelection;
  if (draft.family === "idiom" || draft.sourceValue !== "all" || draft.dateWindow !== "all" ||
      selection?.articles || selection?.query.trim() || (selection?.languageCode && selection.languageCode !== language)) return;
  const parts = (draft.partOfSpeech ?? []).map(partId);
  const article = draft.nounArticles?.length === 1 ? draft.nounArticles[0] : null;
  const filters = {parts, article, vocabulary:draft.vocabulary};
  const dictionaries = draft.materialMode === "selected-dictionaries" ? draft.dictionaryIds : enabled;
  if (selection?.progress && (draft.materialMode ?? "collection") !== "collection") return;
  let source;
  if (selection?.labelId && draft.materialMode === "all-dictionaries") {
    source = {material:{kind:"label", id:selection.labelId}};
  } else if (selection?.labelId) return;
  else if (draft.materialMode === "selected-dictionaries" || draft.materialMode === "all-dictionaries") {
    if (!dictionaries?.length || dictionaries.some(id => !enabled.includes(id))) return;
    source = {dictionaryIds:dictionaries};
  } else if (/^user:[^:]+$/.test(draft.listValue)) {
    source = {material:{kind:"collection", collectionType:"user", id:draft.listValue.slice(5),
      ...(selection?.progress ? {progress:selection.progress} : {}),
      ...(selection?.contains ? {contains:selection.contains} : {})}};
  } else return;
  const scope = parseLibrarySelection({...source, filters});
  return scope ? JSON.stringify({language, ...scope}) : undefined;
}

export function useTrainingCover(owner: string | undefined, body: string | undefined) {
  const load = useCallback(async (signal: AbortSignal) => {
    if (!owner || !body) return null;
    const response = await authenticatedAccountRequest("/api/training/cover", owner, {method:"POST", body, signal});
    if (!response.ok) return null;
    const {src} = await response.json();
    return typeof src === "string" && /^\/card-scenes\/[a-f0-9]{64}\.(webp|jpg|png)$/.test(src) ? src : null;
  }, [body, owner]);
  const read = useRetainedAccountRead(body ?? "", owner ?? "", load, Boolean(owner && body), 0);
  if (!owner || !body || read.status === "error") return;
  if (read.status !== "ready") return {pending:true};
  return {src:read.refreshFailed ? undefined : read.value ?? undefined};
}
