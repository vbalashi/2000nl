import type { PlatformLexicalDetailsV2, PlatformLexicalFormSlotV2, PlatformLexicalVariantV2 } from "../../../../packages/shared/types/platformV2";

export const morphologySlotCopyKeys = {
  plural: "plural",
  diminutive: "diminutive",
  inflected_form: "inflectedForm",
  comparative: "comparative",
  superlative: "superlative",
  present_ik: "presentIk",
  present_jij: "presentJij",
  present_hij: "presentHij",
  present_wij: "presentWij",
  present_plural_other: "presentPluralOther",
  past_singular: "pastSingular",
  past_plural: "pastPlural",
  past_participle: "pastParticiple",
  auxiliary: "auxiliary",
  perfectum: "perfectum",
  replacement_infinitive: "replacementInfinitive",
  forms: "forms",
} as const satisfies Record<PlatformLexicalFormSlotV2 | "perfectum", string>;

type MorphologySlot = Exclude<PlatformLexicalFormSlotV2, "forms">;

export type MorphologyPracticePrompt = {
  id: string;
  lemma: string;
  meaning: string;
  context?: string;
  slot: MorphologySlot;
  answers: string[];
};

function normalizedAnswer(value: string) {
  return value.normalize("NFC").replace(/[’ʼ]/g, "'").trim().replace(/\s+/gu, " ");
}

/** Preserve case, accents, punctuation and word order. */
export function matchesMorphologyAnswer(value: string, answers: readonly string[]) {
  const candidate = normalizedAnswer(value);
  return candidate !== "" && answers.some(answer => normalizedAnswer(answer) === candidate);
}

const practiceSlots = (Object.keys(morphologySlotCopyKeys) as (keyof typeof morphologySlotCopyKeys)[])
  .filter((slot): slot is MorphologySlot => slot !== "forms" && slot !== "perfectum");

const perfectSlots = new Set<MorphologySlot>(["auxiliary", "past_participle", "replacement_infinitive"]);

function exerciseAnswers(variant: PlatformLexicalVariantV2, slot: MorphologySlot) {
  if (
    variant.excludedExercises.includes(slot) ||
    (perfectSlots.has(slot) && variant.excludedExercises.includes("perfectum"))
  ) return [];

  const seen = new Set<string>();
  return (variant.forms[slot] ?? []).filter(answer => {
    const key = normalizedAnswer(answer);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function maskAnswers(text: string, answers: readonly string[]) {
  const alternatives = [...new Set(answers.map(normalizedAnswer).filter(Boolean))]
    .sort((left, right) => right.length - left.length)
    .map(answer => answer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’ʼ]").replace(/ /g, "\\s+"));
  if (!alternatives.length) return text;

  // Whole surface matches protect the answer while retaining the surrounding construction.
  const surface = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alternatives.join("|")})(?![\\p{L}\\p{M}\\p{N}])`, "giu");
  return text.replace(surface, "…");
}

function cueKey(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

type MorphologyPracticeSource = {
  entryId: string;
  headword: string;
  meaning?: string | null;
  lexical?: PlatformLexicalDetailsV2 | null;
};

/** Build self-check prompts for exactly one selected sense, using the editorial policy in the Platform projection. */
export function buildMorphologyPracticePrompts({entryId, headword, meaning, lexical}: MorphologyPracticeSource): MorphologyPracticePrompt[] {
  const lemma = lexical?.unitHeadword?.trim() || headword.trim();
  if (!lexical || lexical.referenceOnly || !lemma || !meaning?.trim()) return [];

  return practiceSlots.flatMap(slot => {
    const variants = lexical.variants.map(variant => ({
      variant,
      answers: exerciseAnswers(variant, slot),
    }));
    const answerSurfaces = variants.flatMap(({variant}) => variant.forms[slot] ?? []);
    const cueMeaning = maskAnswers(meaning.trim().normalize("NFC"), answerSurfaces);
    if (!cueKey(cueMeaning)) return [];

    const scoped = variants.map(({variant, answers}) => {
      const context = maskAnswers(variant.label.trim().normalize("NFC"), answerSurfaces);
      return {variant, answers, context, cue: cueKey(context)};
    });
    const seen = new Set<string>();

    return scoped.flatMap(({variant, answers, context, cue}) => {
      if (!answers.length) return [];
      const answerKey = JSON.stringify(answers.map(normalizedAnswer).sort());
      // A variant needs its own recognizable context when a sibling accepts different answers
      // or excludes the same exercise. Do not mix the siblings' answers into one drill.
      const conflicting = scoped.some(other => other.variant !== variant &&
        JSON.stringify(other.answers.map(normalizedAnswer).sort()) !== answerKey &&
        (!cue || cue === other.cue));
      if (conflicting || seen.has(JSON.stringify([cue, answerKey]))) return [];
      seen.add(JSON.stringify([cue, answerKey]));

      return [{
        id: JSON.stringify([entryId, variant.condition, slot]),
        lemma,
        meaning: cueMeaning,
        ...(cue && cue !== cueKey(cueMeaning) ? {context} : {}),
        slot,
        answers,
      }];
    });
  });
}
