export {libraryTrainingCriteria,parseCollectionProgressFilter,DEFAULT_VOCABULARY_SELECTION,parseVocabularySelection,parseLibraryTrainingSelection,validFrequencyRange,vocabularySelectionActive} from "../../../../packages/shared/vocabulary-selection/v1";
export type {CollectionProgressFilter,FrequencyProfile,VocabularyMaterialKind,MeaningLimit,VocabularySelection,LibraryTrainingSelection} from "../../../../packages/shared/vocabulary-selection/v1";
import type {MeaningLimit} from "../../../../packages/shared/vocabulary-selection/v1";
export const MEANING_LIMIT_STEPS:readonly MeaningLimit[]=[1,2,3,4,5,"all"];
