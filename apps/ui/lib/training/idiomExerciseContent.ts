import type {
  PlatformContentNodeV2,
  PlatformHeadwordGroupV2,
  PlatformIdiomExerciseCandidateV2,
  PlatformSenseCardEntryV2,
} from "../../../../packages/shared/types/platformV2";

export type IdiomTarget = Pick<
  PlatformIdiomExerciseCandidateV2,
  "entryId" | "contentNodeId" | "sourceTextFingerprint"
> & Partial<Pick<PlatformIdiomExerciseCandidateV2, "expressionSourcePath" | "explanationSourcePath">>;

export type IdiomExerciseContent = {
  standalone?: boolean;
  group: PlatformHeadwordGroupV2;
  headword: string;
  headwordPronunciation?: string;
  article?: string;
  partOfSpeech?: PlatformHeadwordGroupV2["header"]["partOfSpeech"];
  coreVocabularyLabel?: "2K";
  entry: PlatformSenseCardEntryV2;
  expression: PlatformContentNodeV2;
  explanation: PlatformContentNodeV2;
  examples: PlatformContentNodeV2[];
};

/** Resolve one exercise from the public content-node projection, never from raw provider data. */
export function resolveIdiomExerciseContent(
  target: IdiomTarget,
  group: PlatformHeadwordGroupV2,
): IdiomExerciseContent | null {
  const entry = group.entries.find(
    (candidate): candidate is PlatformSenseCardEntryV2 =>
      candidate.kind === "sense-card" && candidate.entryId === target.entryId,
  );
  if (!entry) return null;

  const expression = entry.contentNodes.find(
    (node) => node.contentNodeId === target.contentNodeId,
  );
  // A classified standalone idiom uses its own definition as the stable
  // review target. Never promote an ordinary definition based on its text.
  if (target.expressionSourcePath === "headword") {
    if (!expression || expression.kind !== "definition" || expression.parentContentNodeId !== null ||
        expression.sourceTextFingerprint !== target.sourceTextFingerprint ||
        !expression.text.trim() || !group.header.text.trim() ||
        !target.explanationSourcePath?.match(/^raw[.]meanings\[\d+\][.]definition$/) ||
        entry.contentNodes.filter(n => n.kind === "definition" && n.parentContentNodeId === null).length !== 1) return null;
    return {
      standalone: true, group, entry, headword: entry.wordDetails?.lexical?.unitHeadword ?? group.header.text, expression, explanation: expression,
      examples: entry.contentNodes.filter(n => n.kind === "example" && n.text.trim() &&
        (n.parentContentNodeId === null || n.parentContentNodeId === expression.contentNodeId))
        .sort((a,b) => a.order - b.order),
    };
  }
  if (
    !expression ||
    expression.kind !== "idiom" ||
    expression.parentContentNodeId !== null ||
    expression.sourceTextFingerprint !== target.sourceTextFingerprint ||
    !expression.text.trim()
  )
    return null;

  const children = entry.contentNodes.filter(
    (node) => node.parentContentNodeId === expression.contentNodeId,
  );
  const explanations = children.filter(
    (node) => node.kind === "idiom-explanation",
  );
  // A missing or ambiguous explanation is not a usable recall target. Do not
  // borrow a definition or an explanation attached to a sibling expression.
  if (explanations.length !== 1 || !explanations[0].text.trim()) return null;

  const examples = children
    .filter((node) => node.kind === "example" && node.text.trim())
    .sort((left, right) => left.order - right.order);

  return {
    group,
    headword: group.header.text,
    headwordPronunciation: group.header.displayPronunciation ?? undefined,
    article: group.header.article ?? undefined,
    partOfSpeech: entry.partOfSpeech ?? group.header.partOfSpeech,
    coreVocabularyLabel: group.indicators.some(
      (indicator) =>
        indicator.indicatorId === "core-vocabulary.nt2-2000" ||
        indicator.messageKey === "indicator.coreVocabulary.nt22000",
    )
      ? "2K"
      : undefined,
    entry,
    expression,
    explanation: explanations[0],
    examples,
  };
}


export function idiomText(content: IdiomExerciseContent) {
  return content.standalone ? content.headword : content.expression.text;
}
