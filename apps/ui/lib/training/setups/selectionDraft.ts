import type { TrainingRunSelection } from "@/lib/training/useTrainingRunSelection";
import type { TrainingSetupDraft } from "./types";

type Selection = Pick<TrainingRunSelection,
  "family" | "scenarioId" | "modes" | "cardFilter" | "newReviewRatio" | "sessionSize" | "focusFilter"
> & { listValue: string };

/** Project either the current setup or a validated run without mixing their defaults. */
export function selectionDraft({family, scenarioId, modes, cardFilter, listValue, newReviewRatio, sessionSize, focusFilter}: Selection): TrainingSetupDraft {
  return {
    family,
    // The ordinary scope remains persisted as `understanding` while an idiom
    // run is active. The setup draft must still point at the idiom scenario so
    // presets round-trip through validation and can be started again.
    scenarioId: family === "idiom" ? "idiom" : family === "sentence" ? "sentences" : scenarioId,
    modes,
    cardFilter,
    listValue,
    materialMode: focusFilter.dictionaryScope?.mode === "all"
      ? "all-dictionaries"
      : focusFilter.dictionaryScope?.mode === "selected"
        ? "selected-dictionaries"
        : "collection",
    dictionaryIds: focusFilter.dictionaryScope?.dictionaryIds ?? [],
    newReviewRatio,
    sessionSize,
    dateWindow: focusFilter.dateWindow,
    daysAgo: focusFilter.daysAgo,
    sourceValue: focusFilter.sourceId
      ? `source:${focusFilter.sourceId}`
      : focusFilter.sourceKind === "youtube"
        ? "kind:youtube"
        : "all",
    ...(focusFilter.sourceWordStatus ? { sourceWordStatus: focusFilter.sourceWordStatus } : {}),
    ...(focusFilter.vocabulary?{vocabulary:focusFilter.vocabulary}:{}),
    ...(focusFilter.librarySelection?{librarySelection:focusFilter.librarySelection}:{}),
    partOfSpeech: focusFilter.partOfSpeech ?? [],
    nounArticles: focusFilter.nounArticles ?? [],
  };
}
