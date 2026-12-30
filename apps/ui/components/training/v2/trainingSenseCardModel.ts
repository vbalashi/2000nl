import { withoutSourceTranslations } from "@/lib/translation/cardTranslationLanguages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  localizePlatformSemanticTerm,
  projectPlatformV2SenseContent,
  type PlatformV2SenseContentNode,
} from "@/lib/platform/projections/platformV2SenseContent";
import type {
  PlatformAudioCapabilityV2,
  PlatformEntryNoteMaterialV2,
  PlatformHeadwordGroupV2,
  PlatformSenseCardCapabilityV2,
  PlatformSenseCardEntryV2,
  PlatformWordDetailsV2,
} from "../../../../../packages/shared/types/platformV2";

export type TrainingSenseCardContent = PlatformV2SenseContentNode;

export type TrainingSenseCardModel = {
  entryId: string;
  materialSource?: string;
  illustration?: PlatformSenseCardEntryV2["illustration"];
  meaning?: {ordinal:number;total:number};
  noteMaterial?: PlatformEntryNoteMaterialV2[];
  wordDetails?:PlatformWordDetailsV2;
  headword: string;
  plainHeadword?: string;
  article?: string;
  partOfSpeech?: string;
  coreVocabularyLabel?: "2K";
  entryTranslation?: string;
  entryLiteralTranslation?: string;
  entryTranslationAlternatives?: string[];
  requestTranslationCapability?: Extract<
    PlatformSenseCardCapabilityV2,
    { actionId: "request-translation" }
  >;
  definitions: TrainingSenseCardContent[];
  examples: TrainingSenseCardContent[];
  meaningExamples?: TrainingSenseCardContent[];
  repeatCount: number;
  isKnown: boolean;
  audioCapability?: PlatformAudioCapabilityV2;
  learnCapability?: PlatformSenseCardCapabilityV2 & {
    actionId: "start-learning";
  };
  markKnownCapability?: PlatformSenseCardCapabilityV2 & {
    actionId: "mark-known";
  };
  undoKnownCapability?: Extract<
    PlatformSenseCardCapabilityV2,
    { actionId: "undo-known" }
  >;
  reviewCapabilities: Array<
    Extract<PlatformSenseCardCapabilityV2, { actionId: "review-card" }>
  >;
};

const reviewOrder = ["fail", "hard", "success", "easy"] as const;
const definitionKinds = new Set<PlatformV2SenseContentNode["kind"]>([
  "definition",
  "usage-pattern",
  "usage-note",
]);
const exampleKinds = new Set<PlatformV2SenseContentNode["kind"]>([
  "example",
  "idiom",
  "idiom-explanation",
]);

export function buildTrainingSenseCardModel({
  group,
  entry,
  interfaceLanguage,
}: {
  group: PlatformHeadwordGroupV2;
  entry: PlatformSenseCardEntryV2;
  interfaceLanguage: OnboardingLanguage;
}): TrainingSenseCardModel {
  entry = withoutSourceTranslations(entry, group.dictionary.sourceLanguageCode);
  const display = entry.trainingPresentation;
  const { rootNodes: rootContent, orderedNodes } = projectPlatformV2SenseContent(
    display ? { contentNodes: display.contentNodes, capabilities: [] } : entry,
  );
  const meaningExampleIds = new Set<string>();
  const collectMeaningExamples = (node: TrainingSenseCardContent) => {
    if (node.kind === "idiom" || node.kind === "idiom-explanation") return;
    if (node.kind === "example" && node.text.trim()) meaningExampleIds.add(node.contentNodeId);
    node.children.forEach(collectMeaningExamples);
  };
  rootContent.forEach(collectMeaningExamples);
  const meaningExamples = orderedNodes.filter(node => meaningExampleIds.has(node.contentNodeId));
  const capability = <T extends PlatformSenseCardCapabilityV2["actionId"]>(
    actionId: T,
  ) =>
    entry.capabilities.find(
      (candidate): candidate is PlatformSenseCardCapabilityV2 & {
        actionId: T;
      } => candidate.actionId === actionId,
    );
  const pos = entry.partOfSpeech ?? group.header.partOfSpeech;
  const partOfSpeech = localizePlatformSemanticTerm(pos, interfaceLanguage);
  const has2k = group.indicators.some(
    (indicator) =>
      indicator.indicatorId === "core-vocabulary.nt2-2000" ||
      indicator.messageKey === "indicator.coreVocabulary.nt22000",
  );
  const entryTranslation =
    entry.translation?.status === "ready" &&
    entry.translation.isFresh &&
    entry.translation.text
      ? entry.translation.text
      : undefined;
  const unitHeadword = entry.wordDetails?.lexical?.unitHeadword ?? group.header.text;

  return {
    entryId: entry.entryId,
    ...(entry.trainingDictionaryName ? { materialSource: entry.trainingDictionaryName } : {}),
    ...(display ? { materialSource: display.dictionaryName, illustration: display.illustration } :
      entry.illustration ? { illustration: entry.illustration } : {}),
    ...(entry.meaningCount != null && Number.isSafeInteger(entry.meaningCount) && entry.meaningCount > 1 && entry.meaningCount <= 50 &&
      entry.meaningOrdinal != null && Number.isSafeInteger(entry.meaningOrdinal) && entry.meaningOrdinal > 0 && entry.meaningOrdinal <= entry.meaningCount
      ? {meaning:{ordinal:entry.meaningOrdinal,total:entry.meaningCount}} : {}),
    ...(entry.noteMaterial !== undefined ? {noteMaterial:entry.noteMaterial} : {}),
    ...(entry.wordDetails?{wordDetails:entry.wordDetails}:{}),
    headword: unitHeadword === group.header.text ? group.header.displayPronunciation ?? unitHeadword : unitHeadword,
    plainHeadword: unitHeadword,
    ...(group.header.article ? { article: group.header.article } : {}),
    ...(partOfSpeech ? { partOfSpeech } : {}),
    ...(has2k ? { coreVocabularyLabel: "2K" as const } : {}),
    ...(entryTranslation ? { entryTranslation } : {}),
    entryLiteralTranslation: entry.translation?.status === "ready" && entry.translation.isFresh
      ? entry.translation.literalText : undefined,
    entryTranslationAlternatives:
      entry.translation?.status === "ready" && entry.translation.isFresh
        ? (entry.translation.alternativeTexts ?? [])
        : [],
    ...(capability("request-translation")
      ? { requestTranslationCapability: capability("request-translation") }
      : {}),
    definitions: rootContent.filter((item) => definitionKinds.has(item.kind)),
    examples: rootContent.filter((item) => exampleKinds.has(item.kind)),
    meaningExamples,
    repeatCount: entry.card?.scheduler.repeatCount ?? 0,
    isKnown: Boolean(entry.card?.knownMark),
    ...(group.header.audio ? { audioCapability: group.header.audio } : {}),
    ...(capability("start-learning")
      ? { learnCapability: capability("start-learning") }
      : {}),
    ...(capability("mark-known")
      ? { markKnownCapability: capability("mark-known") }
      : {}),
    ...(capability("undo-known")
      ? { undoKnownCapability: capability("undo-known") }
      : {}),
    reviewCapabilities: reviewOrder.flatMap((reviewResult) => {
      const match = entry.capabilities.find(
        (candidate): candidate is Extract<
          PlatformSenseCardCapabilityV2,
          { actionId: "review-card" }
        > =>
          candidate.actionId === "review-card" &&
          candidate.reviewResult === reviewResult,
      );
      return match ? [match] : [];
    }),
  };
}
