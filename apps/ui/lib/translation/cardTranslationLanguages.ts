import type { PlatformSenseCardEntryV2 } from "../../../../packages/shared/types/platformV2";

function code(language?: string | null) {
  return language?.trim().toLowerCase();
}

/** Resolve display and preparation targets for this material only. */
export function cardTranslationLanguages(
  source: string | undefined,
  primary: string | null,
  secondary: string | null = null,
) {
  // Explicitly disabling translations also disables a stored second choice.
  if (!code(primary) || code(primary) === "off") return { primary: null, secondary: null };
  const first = code(primary) === code(source) ? null : primary;
  const second = !code(secondary) || code(secondary) === "off" ||
    code(secondary) === code(source) || code(secondary) === code(primary) ? null : secondary;
  // A single remaining language must also work in single-target exercises.
  return { primary: first ?? second, secondary: first ? second : null };
}

/** An initial or cached card may already contain translations of its own source. */
export function withoutSourceTranslations(entry: PlatformSenseCardEntryV2, source: string): PlatformSenseCardEntryV2 {
  const otherLanguage = (item: {targetLanguageCode: string}) => code(item.targetLanguageCode) !== code(source);
  const filterNodes = (nodes: PlatformSenseCardEntryV2["contentNodes"]) =>
    nodes.map(node => ({...node, translations: node.translations.filter(otherLanguage)}));
  return {
    ...entry,
    translation: entry.translation && otherLanguage(entry.translation) ? entry.translation : null,
    capabilities: entry.capabilities.filter(cap => cap.actionId !== "request-translation" || otherLanguage(cap)),
    contentNodes: filterNodes(entry.contentNodes),
    ...(entry.trainingPresentation && {trainingPresentation: {
      ...entry.trainingPresentation, contentNodes: filterNodes(entry.trainingPresentation.contentNodes),
    }}),
  };
}
