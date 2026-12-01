import type { AssistantFeedbackJourney } from "./assistantFeedbackContract";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { PersonalField } from "@/lib/training/personalArticleClient";
export const kinds = [
  "headword",
  "definition",
  "example",
  "note",
  "synonym",
  "reference",
  "expression",
  "partOfSpeech",
  "nounArticle",
] as const;
export type Suggestion = { kind: (typeof kinds)[number]; text: string; replaces?: { ordinal: number; text: string } };
export type AssistantArticle = {
  kind?: "word" | "expression";
  nounArticle?: "de" | "het" | null;
  partOfSpeech: string | null;
  senses: { definition: string; fields: PersonalField[] }[];
};
export type SourceHit = {
  example?: string;
  entryId: string;
  dictionaryId: string;
  dictionary: string;
  word: string;
  definition: string;
};
export type TrainingScreenFacts = {
  recipe?: import("@/lib/training/availability/model").TrainingAvailabilityRecipe;
  source: string | null;
  studying: number | null;
  dueNow: number | null;
  newAvailable: number | null;
  sessionName: string | null;
  sessionPlanned: number | null;
  sessionCompleted: number | null;
  error: string | null;
};
export type AssistantCollectionMatch = { id: string; name: string; ownership: "owned" | "received"; itemCount: number };
export type AssistantReply = {
  mode: "provider" | "dictionary" | "preview" | "note" | "progress" | "collection" | "training" | "collectionSearch";
  collections?: AssistantCollectionMatch[];
  message: string;
  suggestions: Suggestion[];
  sources?: SourceHit[];
  searched?: boolean;
  noteDraft?: string;
  exampleDraft?: string;
  offerNote?: boolean;
  policyRevision?: string;
  cardDraft?: boolean;
  outOfScope?: boolean;
  needsClarification?: boolean;
  feedback?: { ref: string; journey: AssistantFeedbackJourney };
};
export type AssistantTurn = { role: "user" | "assistant"; text: string };
export function assistantLabels(language: string) {
  return getInterfaceCatalog(language).features.personalAssistant;
}

/** A narrow check for wholly non-Latin Dutch fields, including quoted terms and names. */
export function hasUnexpectedCardScript(language: string, text: string) {
  return language.split("-")[0] === "nl"
    && /\p{L}/u.test(text)
    && !/\p{Script=Latin}/u.test(text);
}
