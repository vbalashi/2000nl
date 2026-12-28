import { DEFAULT_READER_WORDS, MAX_READER_WORDS } from "../platform/readerLimits";
import { readerIssue, readerRepair } from "../providers/textUsage";
import { activeReaderMeaning, readerContract } from "./readerMeaning";
import {
  assertProviderInput,
  ProviderWorkError,
  providerWorkIdentity,
  runProviderWork,
} from "../providers/providerSafety";
import { providerOutputTokenLimit } from "../providers/providerTransport";
import { OpenAITranslator } from "./openaiTranslator";
import { loadTranslationConfigFromEnv } from "./translationProvider";
import {
  normalizeTranslationProviderError,
  safeTranslationProviderError,
} from "./translationProviderFailure";

export const READER_FORMAT = "reader-v1";
const fields = ["format", "purpose", "text", "contextText", "start", "targets", "targetLanguageCode"];
const code = (v: unknown): v is string => typeof v === "string" && /^[a-z]{2,3}$/.test(v) && v !== "und";
const nonEmpty = (v: unknown, limit: number): v is string =>
  typeof v === "string" && !!v.trim() && v.length <= limit;

export function parseReaderRequest(body: Record<string, unknown>, wordLimit = DEFAULT_READER_WORDS) {
  const { text, contextText, start, targets } = body;
  if (
    body.format !== READER_FORMAT ||
    body.purpose !== "pontix-phrase" ||
    Object.keys(body).some((k) => !fields.includes(k)) ||
    !nonEmpty(text, 2000) ||
    !nonEmpty(contextText, 4000) ||
    typeof start !== "number" ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    contextText.slice(start, start + text.length) !== text ||
    !Array.isArray(targets) ||
    !targets.length ||
    targets.length > 4 ||
    !targets.every(code) ||
    // Older platform versions read only the singular target. It must agree with the first row.
    (Object.hasOwn(body, "targetLanguageCode") && body.targetLanguageCode !== targets[0]) ||
    new Set(targets).size !== targets.length
  )
    throw new ProviderWorkError("invalid_reader_selection", 400);
  const words = Array.from(
    text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu),
    (match, id) => ({ id, text: match[0] }),
  );
  if (!words.length) throw new ProviderWorkError("invalid_reader_selection", 400);
  if (!Number.isSafeInteger(wordLimit) || words.length > Math.min(MAX_READER_WORDS, wordLimit)) {
    readerIssue("reader_alignment_limit", undefined, undefined, wordLimit, words.length);
    throw new ProviderWorkError("reader_alignment_limit", 400);
  }
  return { selection: text, sentence: contextText, start, targets, words };
}
type RequestData = ReturnType<typeof parseReaderRequest>;
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  additionalProperties: false,
  required: Object.keys(properties),
});
const list = (items: unknown) => ({ type: "array", items });
const string = { type: "string" };
const readerSchema = (wordCount: number) => object({
  source: {
    ...string,
    description:
      "ISO language of selection, resolved using before and after. Prefer the selected text on mixed-language pages.",
  },
  translations: list(
    object({
      target: { ...string, description: "One row per requested language code in targets order." },
      translation: {
        ...string,
        description:
          "For a target matching source, give the contextual definition or simpler restatement. Otherwise translate the selection idiomatically in natural target word order, ending an unfinished fragment with … .",
      },
      segments: list(
        object({
          text: {
            ...string,
            description:
              "A substring of translation including spaces and punctuation. Concatenate in target order to reproduce translation exactly.",
          },
          ids: {
            ...list({ type: "integer" }),
            description:
              "Zero-based source word IDs, in any order. Several for a fused expression, even non-adjacent. Empty for unaligned punctuation.",
          },
        }),
      ),
      glosses: {
        ...list(string),
        minItems: wordCount,
        maxItems: wordCount,
        description:
          "Write all glosses in this row's target language. Give one short contextual meaning or grammatical role per source word in numeric ID order, including repeats and untranslated words. Never copy a gloss list from a different target language.",
      },
      note: {
        ...string,
        description:
          "Default to an empty string. Only add an insight that cannot be inferred from the answer, in this target language. If the selection is incomplete, explain how the omitted words change the meaning here. No invented motives. Empty for obvious cases.",
      },
    }),
  ),
});
const formatRules = [
  readerContract,
  "Return plain text within the JSON schema. For a same-language definition, link each piece to the word or expression it explains. Give a simpler meaning or grammatical role in each gloss.",
  "Read before + selection + after to infer the speaker, grammatical roles and sense.",
  "For other languages, translate freely in natural TARGET language word order. The meaning and idiomatic quality come first. Once written, split the translation in target order and link the pieces back to source ids. Do not copy source word order.",
  "For other languages, if the selection cuts off a clause, render the fragment alone, preserving the break with an ellipsis. Example: selecting 'but I did' in 'but I did not see him' gives 'но я…' or 'mais je…', never 'но я не…'. Explain the completed meaning separately in note.",
  "Use the smallest independently translatable units. Split possessives from nouns, articles from nouns, and individual verbs from their subjects. Give each a separate segment with its own id. Only use multiple ids where words cannot be translated separately.",
  "Do not repeat the answer or narrate the scene in the note. Use the current target language for every field, including grammatical labels. Check each gloss list independently before returning it. For example, an article can have the gloss «артикль» in ru and «article» in en. Use the polite form when a narrator addresses an unfamiliar reader.",
].join(" ");
function bad(reason: string, row?: number, segment?: number, expected?: number, actual?: number): never {
  readerIssue(reason, row, segment, expected, actual);
  throw safeTranslationProviderError("provider_response_error", null);
}
function record(value: unknown, row?: number, segment?: number): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad("object", row, segment);
  return value as Record<string, unknown>;
}

// Recover only missing spaces at segment boundaries. Never change words or IDs.
function restoreSpacing(parts: { text: string }[], translation: unknown, row: number) {
  if (typeof translation !== "string" || translation.length > 4000) return bad("translation_type_or_size", row);
  let cursor = 0;
  for (const [i, part] of parts.entries()) {
    if (i && translation[cursor] === " " && !part.text.startsWith(" ") && !parts[i - 1].text.endsWith(" ")) {
      if (parts[i - 1].text.length >= 2000) return bad("segment_text", row, i - 1);
      parts[i - 1].text += " ";
      cursor++;
    }
    if (part.text.length > 2000 || !translation.startsWith(part.text, cursor)) return bad("segment_mismatch", row, i);
    cursor += part.text.length;
  }
  if (cursor !== translation.length) return bad("segment_mismatch", row, undefined, translation.length, cursor);
  readerRepair("segment_spacing");
}

// Project only checked fields, including when reading a previously completed lease.
export function checkReaderResult(value: unknown, request: RequestData, generated = false) {
  const { source, translations } = record(value);
  if (!code(source)) return bad("source_language");
  if (!Array.isArray(translations) || translations.length !== request.targets.length)
    return bad("target_count", undefined, undefined, request.targets.length, Array.isArray(translations) ? translations.length : undefined);
  const length = request.words.length;
  const ordered = translations.map((item, index) => record(item, index));
  if (generated && ordered.some((item, i) => item.target !== request.targets[i])) {
    const byTarget = new Map(ordered.map(item => [item.target, item]));
    if (!request.targets.every(target => byTarget.has(target))) return bad("target_language");
    request.targets.forEach((target, i) => { ordered[i] = byTarget.get(target)!; });
    readerRepair("target_order");
  }
  const rows = ordered.map(({ target, segments, glosses, note = "", translation }, index) => {
    if (target !== request.targets[index]) return bad("target_language", index);
    if (!Array.isArray(segments) || !segments.length || segments.length > 120) return bad("segment_count", index);
    if (!Array.isArray(glosses) || glosses.length !== length)
      return bad("gloss_count", index, undefined, length, Array.isArray(glosses) ? glosses.length : undefined);
    const invalid = glosses.findIndex(s => !nonEmpty(s, 240));
    if (invalid >= 0) return bad("gloss_text", index, invalid);
    if (typeof note !== "string" || note.length > 500) return bad("note", index);
    const parts = segments.map((segment, i) => {
      const { ids, text } = record(segment, index, i);
      if (typeof text !== "string" || !text.length || text.length > 2000) return bad("segment_text", index, i);
      if (!Array.isArray(ids)) return bad("word_ids", index, i);
      if (new Set(ids).size !== ids.length) return bad("duplicate_word_id", index, i);
      if (!ids.every(n => Number.isInteger(n) && n >= 0 && n < length)) return bad("word_id_range", index, i);
      return { text, ids };
    });
    const joined = () => parts.map(s => s.text).join("");
    if (translation !== undefined && translation !== joined()) {
      if (!generated) return bad("segment_mismatch", index);
      restoreSpacing(parts, translation, index);
    }
    if (!nonEmpty(joined(), 4000)) return bad("translation_length", index);
    if (!parts.some(s => s.ids.length && s.text.trim())) return bad("no_alignment", index);
    return { target: request.targets[index], segments: parts, glosses, note };
  });
  const result = { source, translations: rows };
  if (JSON.stringify(result).length > 64000) return bad("result_size");
  return result;
}

export async function readerTranslation(accountId: string, request: RequestData) {
  // Only presentation order may vary. Each language includes its own contextual note.
  const input = { ...request, targets: [...request.targets].sort() };
  const inputCharacters = assertProviderInput("translation", [input.selection, input.sentence]);
  const config = loadTranslationConfigFromEnv();
  if (config.provider !== "openai" || !config.apiKeys.openai)
    throw new ProviderWorkError("reader_unavailable", 503);
  const model = config.models?.openai;
  const apiUrl = config.apiUrls?.openai;
  const translator = new OpenAITranslator({ apiKey: config.apiKeys.openai, apiUrl, model, timeoutMs: 40000 });
  const { selection, sentence, start, words, targets } = input;
  const message = {
    before: sentence.slice(0, start),
    selection,
    after: sentence.slice(start + selection.length),
    words,
    targets,
  };
  const singleWord = words.length === 1;
  const schema = readerSchema(words.length);
  const instruction = [await activeReaderMeaning(), formatRules].join(" ");
  const identity = providerWorkIdentity([
    READER_FORMAT,
    accountId,
    input,
    model,
    apiUrl,
    providerOutputTokenLimit(),
    schema,
    instruction,
    ...(singleWord ? ["single-word-v1"] : []),
  ]);
  const work = await runProviderWork({
    kind: "text",
    retention: "reader-30d",
    accountId,
    inputCharacters,
    identity,
    failureCode: (e) => normalizeTranslationProviderError(e).failure.code,
    execute: async () => {
      const content = await translator.translateReader(
        [
          { role: "system", content: instruction },
          { role: "user", content: JSON.stringify(message) },
        ],
        schema,
        singleWord,
      );
      if (content.length > 64000) return bad("content_size");
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return bad("content_json");
      }
      return { ...checkReaderResult(parsed, input, true), cacheClass: "pontix-reader-v1" };
    },
  });
  if (work.status === "pending") return { ...work, format: READER_FORMAT };
  if (work.result?.cacheClass !== "pontix-reader-v1") return bad("cache_class");
  const checked = checkReaderResult(work.result, input);
  return {
    format: READER_FORMAT,
    status: "ready",
    cached: work.cached,
    source: checked.source,
    translations: request.targets.map((t) => checked.translations[input.targets.indexOf(t)]),
  };
}
