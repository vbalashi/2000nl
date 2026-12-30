import { withoutSourceTranslations } from "@/lib/translation/cardTranslationLanguages";
import {getUiMessages} from "@/lib/uiMessages";
import type {MeaningLearningProgress} from '../../../../../packages/shared/types/meaningLearningProgress';
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import {
  localizePlatformSemanticTerm,
  projectPlatformV2SenseContent,
  type PlatformV2SenseContentNode,
} from "@/lib/platform/projections/platformV2SenseContent";
import type {
  PlatformAudioCapabilityV2,
  PlatformCrossReferenceEntryV2,
  PlatformEntryNoteMaterialV2,
  PlatformHeadwordGroupV2,
  PlatformSenseCardCapabilityV2,
  PlatformSenseCardEntryV2,
  PlatformWordDetailsV2,
} from "../../../../../packages/shared/types/platformV2";
import type { CardTypeId } from "../../../../../packages/shared/types/platform";

type StartOrMarkCapability = Extract<
  PlatformSenseCardCapabilityV2,
  { actionId: "start-learning" | "mark-known" }
>;

export type LibraryStartLearningCapability = StartOrMarkCapability & {
  actionId: "start-learning";
};
export type LibraryMarkKnownCapability = StartOrMarkCapability & {
  actionId: "mark-known";
};
export type LibraryUndoKnownCapability = Extract<
  PlatformSenseCardCapabilityV2,
  { actionId: "undo-known" }
>;
export type LibraryReportCapability = Extract<
  PlatformSenseCardCapabilityV2,
  { actionId: "report-content" }
>;
export type LibraryReviewCapability = Extract<PlatformSenseCardCapabilityV2, { actionId: "review-card" }>;
export type LibraryMutationCapability =
  | LibraryStartLearningCapability
  | LibraryMarkKnownCapability
  | LibraryUndoKnownCapability
  | LibraryReviewCapability;

export type LibrarySenseContent = PlatformV2SenseContentNode;

export type LibrarySenseCardModel = {
  meaningProgress?: MeaningLearningProgress;
  entryId: string;
  noteMaterial?: PlatformEntryNoteMaterialV2[];
  personalReferences?: PlatformSenseCardEntryV2["personalReferences"];
  canEditPersonal?: boolean;
  canArchive?: boolean;
  wordDetails?: PlatformWordDetailsV2;
  referenceOnly?: true;
  matchEvidence?: PlatformSenseCardEntryV2["matchEvidence"];
  cardTypeId: CardTypeId;
  displayOrdinal: number | null;
  partOfSpeech: string | null;
  definition: LibrarySenseContent | null;
  illustration?: PlatformSenseCardEntryV2["illustration"];
  entryTranslation: string | null;
  entryLiteralTranslation?: string;
  entryTranslationAlternatives: string[];
  translationNeedsPreparation?: boolean;
  translationStatus: PlatformSenseCardEntryV2["translation"] extends infer _State
    ? NonNullable<PlatformSenseCardEntryV2["translation"]>["status"] | null
    : never;
  details: LibrarySenseContent[];
  repeatCount: number;
  reviewCount?: number | null;
  lastGrade?: 1 | 2 | 3 | 4 | null;
  nextDueAt?: string | null;
  schedulerPhase: NonNullable<PlatformSenseCardEntryV2["card"]>["scheduler"]["phase"] | null;
  reviewCapabilities: LibraryReviewCapability[];
  startLearning: LibraryStartLearningCapability | null;
  markKnown: LibraryMarkKnownCapability | null;
  undoKnown: LibraryUndoKnownCapability | null;
  reportCapability: LibraryReportCapability | null;
};

export type LibraryCrossReferenceModel = {
  crossReferenceId: string;
  displayOrdinal: number | null;
  label: string | null;
  text: string;
  targetQuery: string;
  targetHeadwordGroupId: string | null;
  targetEntryId: string | null;
  sourceDictionaryId: string;
  followLabel: string;
  matchEvidence?: PlatformCrossReferenceEntryV2["matchEvidence"];
};

export type LibraryGroupPresentation =
  | { kind: "sense-card"; meaning: LibrarySenseCardModel }
  | { kind: "cross-reference"; reference: LibraryCrossReferenceModel };

export type LibrarySenseCardGroupModel = {
  headwordGroupId?: string;
  article: string | null;
  isOwnPersonal?: boolean;
  dictionaryName?: string | null;
  dictionaryId?: string;
  formPartOfSpeech?: string;
  headword: string;
  plainHeadword?: string;
  audioCapability: PlatformAudioCapabilityV2 | null;
  partOfSpeech: string | null;
  coreVocabularyLabel: string | null;
  senseCount: number;
  meanings: LibrarySenseCardModel[];
  crossReferences: LibraryCrossReferenceModel[];
  presentations: LibraryGroupPresentation[];
};

export type LibrarySenseCardViewState = Record<
  string,
  { expanded: boolean; translationVisible: boolean }
>;

export function librarySenseCardIdentity(
  entryId: string,
  cardTypeId: CardTypeId,
): string {
  return `${entryId}\u0000${cardTypeId}`;
}

export function reconcileLibrarySenseCardViewState(
  current: LibrarySenseCardViewState,
  meanings: Array<Pick<LibrarySenseCardModel, "entryId" | "cardTypeId">>,
): LibrarySenseCardViewState {
  return Object.fromEntries(
    meanings.map((meaning, index) => {
      const identity = librarySenseCardIdentity(
        meaning.entryId,
        meaning.cardTypeId,
      );
      return [
        identity,
        current[identity] ?? {
          expanded: index === 0,
          translationVisible: false,
        },
      ];
    }),
  );
}

export function buildLibrarySenseCardGroupModel(
  group: PlatformHeadwordGroupV2,
  interfaceLanguage: OnboardingLanguage,
  requestedCardTypeId: CardTypeId = "word-to-definition",
): LibrarySenseCardGroupModel {
  const senseEntries = group.entries.filter(
    (entry): entry is PlatformSenseCardEntryV2 => entry.kind === "sense-card",
  );
  const t = (key: string, variables?: Record<string, string | number>) =>
    platformV2Message(interfaceLanguage, key, variables);
  const partOfSpeech = group.header.partOfSpeech;
  const coreVocabulary = group.indicators.find(
    (indicator) => indicator.indicatorId === "core-vocabulary",
  );
  const crossReferences = group.entries
    .filter((entry) => entry.kind === "cross-reference")
    .map((entry) => ({
      crossReferenceId: entry.crossReferenceId,
      displayOrdinal: group.entryCount > 1 ? entry.meaningOrdinal : null,
      label: entry.label
        ? platformV2Message(interfaceLanguage, entry.label.messageKey)
        : null,
      text: entry.text,
      targetQuery: entry.target.query,
      targetHeadwordGroupId: entry.target.headwordGroupId ?? null,
      targetEntryId: entry.target.entryId ?? null,
      sourceDictionaryId: group.dictionary.dictionaryId,
      ...(entry.matchEvidence ? { matchEvidence: entry.matchEvidence } : {}),
      followLabel: platformV2Message(
        interfaceLanguage,
        entry.capabilities.find(
          (capability) => capability.actionId === "follow-cross-reference",
        )?.messageKey ?? "crossReference.follow",
      ),
    }));

  const meanings = senseEntries.map((entry) =>
    buildMeaning(
      withoutSourceTranslations(entry, group.dictionary.sourceLanguageCode),
      group.entryCount,
      requestedCardTypeId,
      interfaceLanguage,
    ),
  );
  const meaningById = new Map(
    meanings.map((meaning) => [meaning.entryId, meaning]),
  );
  const referenceById = new Map(
    crossReferences.map((reference) => [reference.crossReferenceId, reference]),
  );
  return {
    headwordGroupId: group.headwordGroupId,
    article: group.header.article ?? null,
    isOwnPersonal: group.dictionary.isOwnPersonal,
    dictionaryName: group.dictionary.displayName,
    dictionaryId: group.dictionary.dictionaryId,
    formPartOfSpeech: group.header.partOfSpeech?.sourceValue,
    headword: group.header.displayPronunciation ?? group.header.text,
    plainHeadword: group.header.text,
    audioCapability: group.header.audio ?? null,
    partOfSpeech: group.header.personalKind === "expression" ? getUiMessages(interfaceLanguage).article.expression
      : localizePlatformSemanticTerm(partOfSpeech,interfaceLanguage),
    coreVocabularyLabel: coreVocabulary ? t(coreVocabulary.messageKey) : null,
    senseCount: group.senseCount,
    crossReferences,
    meanings,
    presentations: group.entries.flatMap<LibraryGroupPresentation>((entry) =>
      entry.kind === "sense-card"
        ? meaningById.has(entry.entryId)
          ? [
              {
                kind: "sense-card" as const,
                meaning: meaningById.get(entry.entryId)!,
              },
            ]
          : []
        : referenceById.has(entry.crossReferenceId)
          ? [
              {
                kind: "cross-reference" as const,
                reference: referenceById.get(entry.crossReferenceId)!,
              },
            ]
          : [],
    ),
  };
}

function buildMeaning(
  entry: PlatformSenseCardEntryV2,
  entryCount: number,
  requestedCardTypeId: CardTypeId,
  interfaceLanguage: OnboardingLanguage,
): LibrarySenseCardModel {
  const { orderedNodes: content, rootNodes } =
    projectPlatformV2SenseContent(entry);
  const summaryId = entry.summaryContentNodeId;
  const definition =
    content.find((node) => node.contentNodeId === summaryId) ??
    content.find((node) => node.kind === "definition") ??
    content[0] ??
    null;
  const referenceOnly = entry.referenceOnly || entry.wordDetails?.lexical?.referenceOnly;

  return {
    entryId: entry.entryId,
    ...(entry.noteMaterial !== undefined ? {noteMaterial:entry.noteMaterial} : {}),
    personalReferences: entry.personalReferences,
    canEditPersonal: entry.authorActions?.canEditPersonal === true,
    canArchive: entry.authorActions?.canArchive === true,
    ...(entry.wordDetails ? {wordDetails:entry.wordDetails} : {}),
    ...(referenceOnly ? { referenceOnly: true as const } : {}),
    ...(entry.matchEvidence ? { matchEvidence: entry.matchEvidence } : {}),
    cardTypeId: entry.card?.cardTypeId ?? requestedCardTypeId,
    displayOrdinal: entryCount > 1 ? entry.meaningOrdinal : null,
    partOfSpeech: localizePlatformSemanticTerm(
      entry.partOfSpeech,
      interfaceLanguage,
    ),
    definition,
    ...(entry.illustration && !referenceOnly && definition?.kind === "definition" && definition.text.trim()
      ? { illustration: entry.illustration }
      : {}),
    entryTranslation:
      entry.translation?.status === "ready" && entry.translation.isFresh
        ? (entry.translation.text ?? null)
        : null,
    entryLiteralTranslation: entry.translation?.status === "ready" && entry.translation.isFresh
      ? entry.translation.literalText : undefined,
    entryTranslationAlternatives:
      entry.translation?.status === "ready" && entry.translation.isFresh
        ? (entry.translation.alternativeTexts ?? [])
        : [],
    translationStatus: entry.translation?.status ?? null,
    translationNeedsPreparation: entry.capabilities.some(capability => capability.actionId === "request-translation"),
    details: rootNodes.filter(
      (node) => node.contentNodeId !== definition?.contentNodeId,
    ),
    repeatCount: entry.card?.scheduler.repeatCount ?? 0,
    reviewCount: entry.card?.scheduler.reviewCount ?? null,
    lastGrade: entry.card?.scheduler.lastGrade ?? null,
    nextDueAt: entry.card?.scheduler.phase === "learning"
      ? entry.card.scheduler.learningDueAt ?? entry.card.scheduler.nextReviewAt ?? null
      : entry.card?.scheduler.nextReviewAt ?? null,
    meaningProgress: referenceOnly ? undefined : entry.card?.meaningProgress,
    schedulerPhase: referenceOnly ? null : entry.card?.scheduler.phase ?? null,
    reviewCapabilities: !referenceOnly && entry.card?.cardTypeId === "word-to-definition" &&
      ["learning", "reviewing"].includes(entry.card.scheduler.phase)
      ? (["fail", "hard", "success", "easy"] as const).flatMap((reviewResult) => {
        const match = entry.capabilities.find((candidate): candidate is LibraryReviewCapability =>
          candidate.actionId === "review-card" && candidate.reviewResult === reviewResult &&
          candidate.target.entryId === entry.entryId && candidate.target.cardTypeId === "word-to-definition" &&
          candidate.target.stateRevision === entry.card?.stateRevision);
        return match ? [match] : [];
      }) : [],
    startLearning: referenceOnly ? null : capability(entry, "start-learning"),
    markKnown: referenceOnly ? null : capability(entry, "mark-known"),
    undoKnown: referenceOnly ? null : capability(entry, "undo-known"),
    reportCapability:
      entry.capabilities.find(
        (candidate): candidate is LibraryReportCapability =>
          candidate.actionId === "report-content" &&
          candidate.target.kind === "entry",
      ) ?? null,
  };
}

function capability(
  entry: PlatformSenseCardEntryV2,
  actionId: "start-learning",
): LibraryStartLearningCapability | null;
function capability(
  entry: PlatformSenseCardEntryV2,
  actionId: "mark-known",
): LibraryMarkKnownCapability | null;
function capability(
  entry: PlatformSenseCardEntryV2,
  actionId: "undo-known",
): LibraryUndoKnownCapability | null;
function capability(
  entry: PlatformSenseCardEntryV2,
  actionId: "start-learning" | "mark-known" | "undo-known",
): LibraryMutationCapability | null {
  return (entry.capabilities.find(
    (candidate) => candidate.actionId === actionId,
  ) ?? null) as LibraryMutationCapability | null;
}
