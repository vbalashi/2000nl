import { localizedField } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  localizePlatformSemanticTerm,
  projectPlatformV2SenseContent,
} from "@/lib/platform/projections/platformV2SenseContent";
import type { TrainingExercisePresentation } from "./exerciseCardPresentation";
import { idiomText, type IdiomExerciseContent } from "./idiomExerciseContent";
import { idiomHeadwordTranslation } from "./idiomHeadwordTranslation";

/** Only the resolved target and its owned children enter the shared templates. */
export function buildIdiomCardPresentation({
  content,
  direction,
  interfaceLanguage,
  translationTargetLanguageCode,
  repeatCount = 0,
}: {
  content: IdiomExerciseContent;
  direction: "direct" | "reverse";
  interfaceLanguage: OnboardingLanguage;
  translationTargetLanguageCode: string | null;
  repeatCount?: number;
}): TrainingExercisePresentation {
  const headwordTranslation = idiomHeadwordTranslation(content, translationTargetLanguageCode);
  const { rootNodes } = projectPlatformV2SenseContent({
    capabilities: [],
    contentNodes: [
      ...content.standalone ? [] : [content.expression],
      content.explanation,
      ...content.examples,
    ].map((node) => ({
      ...node,
      translations: node.translations.filter(
        (t) => t.targetLanguageCode === translationTargetLanguageCode,
      ),
    })),
  });
  return {
    promptTarget: { contentNodeId: direction === "direct" ? content.expression.contentNodeId : content.explanation.contentNodeId, kind: "text" },
    ...(content.standalone ? { standaloneIdiom: { scene: content.entry.illustration, reverse: direction === "reverse" } } : {}),
    label: direction === "direct"
      ? localizedField("idiomPrompt", "meaning")[interfaceLanguage]
      : localizedField("idiomPrompt", "expression")[interfaceLanguage],
    prompt:
      direction === "direct"
        ? { kind: "expression", text: idiomText(content) }
        : { kind: "explanation", text: content.explanation.text },
    hint: !content.standalone && content.headword.trim()
      ? {
          text: content.headword,
          label: localizedField("idiomPrompt", "headword")[
            interfaceLanguage
          ],
        }
      : undefined,
    answer: {
      ...(content.entry.noteMaterial !== undefined ? {noteMaterial:content.entry.noteMaterial} : {}),
      headword: content.headwordPronunciation ?? content.headword,
      plainHeadword: content.headword,
      article: content.article,
      coreVocabularyLabel: content.coreVocabularyLabel,
      partOfSpeech:
        localizePlatformSemanticTerm(
          content.partOfSpeech ?? content.entry.partOfSpeech,
          interfaceLanguage,
        ) ?? undefined,
      ...(headwordTranslation ? {
        entryTranslation: headwordTranslation.text,
        entryLiteralTranslation: headwordTranslation.literalText,
        entryTranslationAlternatives: headwordTranslation.alternatives,
      } : {}),
      repeatCount,
      definitions: content.standalone ? rootNodes.filter(n => n.kind === "definition") : [],
      examples: content.standalone ? rootNodes.filter(n => n.kind === "example") : rootNodes,
    },
  };
}
