import type { TranslationOverlay } from "../types";
import type { DictionaryMeaningTranslationResultV1 } from "./dictionaryMeaningTranslationContract";

export function buildDictionaryMeaningTranslationArtifact(
  result: DictionaryMeaningTranslationResultV1,
): TranslationOverlay {
  const overlay: TranslationOverlay = {
    entryTranslation: result.entryTranslation,
    ...(result.entryTranslation
      ? {
          headword: result.entryTranslation.primaryText,
        }
      : {}),
    meanings: [{}],
  };
  for (const sourceField of result.contentTranslations) {
    if (sourceField.fieldId === "headword:idiom") {
      overlay.headwordIdiom = { text: sourceField.text,
        ...(sourceField.literalText ? { literalText: sourceField.literalText } : {}) };
      continue;
    }
    if (sourceField.fieldId.startsWith("lexical:")) {
      (overlay.lexical ??= {})[sourceField.fieldId] = sourceField.text;
      continue;
    }
    const scoped=sourceField.fieldId.match(/^meaning:(\d+):(.+)$/);
    const meaningIndex=scoped?Number(scoped[1]):0;
    overlay.meanings![meaningIndex]??={};
    const meaning=overlay.meanings![meaningIndex];
    const field=scoped?{...sourceField,fieldId:scoped[2]}:sourceField;
    if (field.fieldId === "definition") meaning.definition = field.text;
    if (field.fieldId === "usage-pattern") meaning.context = field.text;
    if (field.fieldId === "usage-note") meaning.note = field.text;
    const relationMatch = field.fieldId.match(/^(synonym|antonym):(\d+)$/);
    if (relationMatch) {
      const key = relationMatch[1] === "synonym" ? "synonyms" : "antonyms";
      meaning[key] ??= [];
      meaning[key][Number(relationMatch[2])] = field.text;
    }
    const exampleMatch = field.fieldId.match(/^example:(\d+)$/);
    if (exampleMatch) {
      meaning.examples ??= [];
      meaning.examples[Number(exampleMatch[1])] = field.text;
    }
    const idiomMatch = field.fieldId.match(/^idiom:(\d+)$/);
    if (idiomMatch) {
      meaning.idioms ??= [];
      meaning.idioms[Number(idiomMatch[1])] = { expression: field.text, ...(field.literalText ? { literalText: field.literalText } : {}) };
    }
    const explanationMatch = field.fieldId.match(/^idiom:(\d+):explanation$/);
    if (explanationMatch) {
      meaning.idioms ??= [];
      const index = Number(explanationMatch[1]);
      const existing = meaning.idioms[index];
      meaning.idioms[index] = {
        ...(existing && typeof existing === "object" ? existing : {}),
        explanation: field.text,
      };
    }
    const idiomExampleMatch = field.fieldId.match(
      /^idiom:(\d+):example:(\d+)$/,
    );
    if (idiomExampleMatch) {
      meaning.idioms ??= [];
      const idiomIndex = Number(idiomExampleMatch[1]);
      const exampleIndex = Number(idiomExampleMatch[2]);
      const existing = meaning.idioms[idiomIndex];
      const idiom = {
        ...(existing && typeof existing === "object" ? existing : {}),
      };
      idiom.examples ??= [];
      idiom.examples[exampleIndex] = field.text;
      meaning.idioms[idiomIndex] = idiom;
    }
  }
  return overlay;
}
