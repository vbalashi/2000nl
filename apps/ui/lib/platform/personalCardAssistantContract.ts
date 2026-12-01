import type { AssistantFeedbackJourney } from "./assistantFeedbackContract";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { TrainingSessionSize } from "@/lib/types";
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
export type DraftCollectionTarget = Pick<CollectionAdditionPreview,"collections" | "selectedCollectionId">;
export type AssistantImportSource = {kind:"subtitles" | "web" | "text"; title?:string; url?:string; platform?:"youtube"};
export type DraftImportCollection = {
  name: string; source: AssistantImportSource["kind"]; platform?: AssistantImportSource["platform"]; materialTitle?: string; url?: string;
};
export type ImportCollectionTarget = DraftImportCollection & { importId: string; itemKey: string };
export type ImportCollectionReceipt = { id: string; name: string; labelIds: string[]; labelNames: string[] };
export type AssistantPassageDraft = {word:string;definition:string;example?:string};
export type AssistantEditorDraft = {collectionTarget?:DraftCollectionTarget; word:string; definition:string; partOfSpeech:string | null; article:"de" | "het" | null; kind:"word" | "expression"; fields:PersonalField[]};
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
export type AssistantTrainingMatch = { id: string; name: string; languageCode: string; sessionSize?: TrainingSessionSize };
export type AssistantCollectionMatch = { id: string; name: string; ownership: "owned" | "received"; itemCount: number };
export const assistantCollectionWordLimit = 100;
export const assistantGlobalQuestionLimit = 6000;
export type CollectionAdditionRow = {
  term: string;
  status: "found" | "missing" | "duplicate" | "unavailable";
  candidates: SourceHit[];
};
export type CollectionAdditionPreview = {
  collections: AssistantCollectionMatch[];
  selectedCollectionId?: string;
  rows: CollectionAdditionRow[];
  estimatedA2?: number;
};
export type CollectionAdditionReceipt = { collectionId: string; addedCount: number; existingCount: number };
export function parseCollectionAdditionReceipt(
  value: unknown, collectionId: string, count: number,
): CollectionAdditionReceipt | null {
  if (!value || typeof value !== "object") return null;
  const receipt = value as CollectionAdditionReceipt;
  return receipt.collectionId === collectionId &&
    Number.isSafeInteger(receipt.addedCount) && receipt.addedCount >= 0 &&
    Number.isSafeInteger(receipt.existingCount) && receipt.existingCount >= 0 &&
    receipt.addedCount + receipt.existingCount === count ? receipt : null;
}
export type AssistantDictionaryMatch = {id:string;name:string;languageCode:string;entryCount:number};
export type AssistantReply = {
  mode: "provider" | "dictionary" | "preview" | "note" | "progress" | "collection" | "training" | "trainingSearch" | "dictionarySearch" | "collectionSearch" | "collectionAddition";
  collectionAddition?: CollectionAdditionPreview;
  collections?: AssistantCollectionMatch[];
  dictionaries?: AssistantDictionaryMatch[];
  trainings?: AssistantTrainingMatch[];
  message: string;
  suggestions: Suggestion[];
  sources?: SourceHit[];
  searched?: boolean;
  noteDraft?: string;
  exampleDraft?: string;
  offerNote?: boolean;
  appAction?: "exclude_meaning" | "open_feedback";
  feedbackDraft?: string;
  passageDrafts?: AssistantPassageDraft[];
  importSource?: AssistantImportSource;
  policyRevision?: string;
  cardDraft?: boolean;
  editorDraft?: AssistantEditorDraft;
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
