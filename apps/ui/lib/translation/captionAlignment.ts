export type CaptionUnit = {
  indices: number[];
  kind: "word" | "expression" | "separable";
  lemma: string;
  gloss: string;
  wordGlosses?: (string | null)[];
  wordplay?: true;
  reference?: string;
};

export const MAX_CAPTION_TOKENS = 64;

// The wire format uses zero-based whitespace token indices, including punctuation-only tokens.
export function captionTokens(text: string) {
  return text.trim().split(/\s+/u);
}

// Constrain the shape at generation time as well as validating the actual indices locally.
export const captionResponseFormat = {
  type: "json_schema",
  json_schema: {
    name: "caption_translation",
    strict: true,
    schema: {
      type: "object", additionalProperties: false,
      required: ["translations", "literalTranslations", "note", "alignment"],
      properties: {
        translations: { type: "array", items: { type: "string" } },
        literalTranslations: { type: "array", items: { type: "string" } },
        note: { type: ["string", "null"] },
        alignment: {
          type: "array",
          description: "Partition by SOURCE dictionary expressions. Select the longest established idiom as one unit including its fixed preposition, complements AND governing verb (even if it comes last). Never group just the noun phrase inside a verbal idiom. A split verb excludes unrelated tokens. Then list every remaining word once.",
          items: {
            type: "object", additionalProperties: false, required: ["indices", "kind", "lemma", "gloss", "components"],
            properties: {
              indices: { type: "array", items: { type: "integer" }, description: "Source token indices in ascending order, possibly discontinuous." },
              kind: { type: "string", enum: ["word", "expression", "separable"], description: "Single word, fixed expression, or separated verb with its particle." },
              lemma: { type: "string", description: "Source dictionary form, joined infinitive for separable verbs." },
              gloss: { type: "string", description: "Short contextual translation of this unit in the target language." },
              components: {
                type: "array",
                description: "For a fixed expression give each meaningful individual word's own short translation in this context. Preserve the figurative sense of the verb. Use [] for a single word or a split verb. Omit opaque components rather than inventing meanings.",
                items: {
                  type: "object", additionalProperties: false, required: ["index", "gloss"],
                  properties: {
                    index: { type: "integer", description: "Original source index in indexedTokens, one of this group's indices." },
                    gloss: { type: "string", description: "One natural target-language word, verb in the infinitive. Never the entire expression." },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

// The contextual schema has its own cache fingerprint. The regular schema
// stays byte-for-byte unchanged for already translated standalone captions.
export function captionFormatFor(contextText?: string | null) {
  if (!contextText) return captionResponseFormat;
  const format = structuredClone(captionResponseFormat);
  const alignment = format.json_schema.schema.properties.alignment;
  alignment.description = "Only indexedTokens belong to the current caption. contextText contains preceding dialogue. A pun or deliberate twist on words in that dialogue is one wordplay unit, including its articles. Its gloss conveys the joke in the target language, consistent with the sentence translation. Never invent dictionary idioms or unrelated literal senses for its parts. Otherwise: " + alignment.description;
  const meaning = "For a play on an earlier idiom, express its actual idiomatic meaning using an established target-language equivalent if available. Do not transliterate isolated fragments or translate them literally.";
  Object.assign(format.json_schema.schema.properties.translations, { description: meaning });
  const fields = alignment.items.properties;
  fields.gloss.description += " " + meaning;
  fields.kind.enum.push("wordplay");
  fields.kind.description += " Use wordplay for a pun or playful reuse of a quoted phrase.";
  fields.components.description += " For wordplay use [] only.";
  fields.lemma.description += " For wordplay copy the exact spoken words.";
  alignment.items.required.push("reference");
  Object.assign(fields, { reference: {
    type: ["string", "null"],
    description: "For wordplay only, copy the exact short expression from contextText that is being played on. Otherwise null.",
  } });
  return format;
}

// A bad optional annotation must never discard the sentence translation.
export function parseCaptionUnits(raw: unknown, text: string, contextText?: string | null): CaptionUnit[] | undefined {
  const tokens = captionTokens(text);
  if (!Array.isArray(raw) || !raw.length || raw.length > tokens.length || tokens.length > MAX_CAPTION_TOKENS) return;
  const used = new Set<number>();
  const units: CaptionUnit[] = [];
  for (const unit of raw) {
    if (!unit || typeof unit !== "object") continue;
    const { indices, gloss } = unit;
    if (!Array.isArray(indices) || !indices.length || indices.length > tokens.length ||
        indices.some((n, i) => !Number.isInteger(n) || n < 0 || n >= tokens.length || used.has(n) ||
          (i > 0 && n <= indices[i - 1]) || !/[\p{L}\p{N}]/u.test(tokens[n]))) continue;
    const wordplay = !!contextText && unit.kind === "wordplay";
    const quote = wordplay && typeof unit.reference === "string" ? unit.reference.trim() : "";
    const reference = quote.length >= 2 && quote.length <= 96 && !/[\p{Cc}\p{Cf}]/u.test(quote) &&
      contextText?.includes(quote) ? quote : undefined;
    // A one-off joke has no dictionary lemma. Never persist an invented one.
    const kind = wordplay ? "expression" : unit.kind;
    const lemma = wordplay
      ? indices.map((index: number) => tokens[index]).join(" ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "")
      : unit.lemma;
    if ((kind !== "word" && kind !== "expression" && kind !== "separable") ||
        (kind === "word") !== (indices.length === 1) ||
        typeof lemma !== "string" || !lemma.trim() || lemma.length > 128 ||
        typeof gloss !== "string" || !gloss.trim() || gloss.length > 180 ||
        /[\p{Cc}\p{Cf}]/u.test(lemma + gloss)) continue;
    indices.forEach(n => used.add(n));
    // Bind sparse component glosses by source position. A missing component
    // must not shift a later gloss to a different word.
    const components: unknown = wordplay ? [] : unit.components;
    const wordGlosses = kind === "expression" && Array.isArray(components) && components.length <= indices.length
      ? indices.map((index: number) => {
        const matches = components.filter(part => part?.index === index);
        const value = matches.length === 1 && matches[0].gloss;
        return typeof value === "string" && value.trim() && value.length <= 128 &&
          !/[\p{Cc}\p{Cf}]/u.test(value) && value.trim().toLowerCase() !== gloss.trim().toLowerCase()
          ? value.trim() : null;
      }) : undefined;
    units.push({ indices, kind, lemma: lemma.trim(), gloss: gloss.trim(), ...(wordGlosses && { wordGlosses }),
      ...(wordplay && { wordplay: true as const }), ...(reference && { reference }) });
  }
  return units.length ? units.sort((a, b) => a.indices[0] - b.indices[0]) : undefined;
}
