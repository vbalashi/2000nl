import type { DictionaryLookupPayload } from "@/lib/platform/lookupService";
import { DICTIONARY_MEANING_TRANSLATION_LIMITS } from "@/lib/translation/dictionaryMeaningTranslationContract";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";
import { sanitizeTranslationOverlay } from "@/lib/translation/translationArtifactSafety";

export type GuestCardTranslation = {
  word: string | null;
  definition: string | null;
  example: string | null;
};

type Candidate = {
  provider: string;
  overlay: unknown;
  sourceContentRevision: string | null;
  sourceFingerprint: string | null;
  policyVersion: string | null;
  providerRevision: string | null;
};

export type CachedGuestTranslation = {
  entry: DictionaryLookupPayload;
  approved: { word: string; definition: string; example: string | null };
  candidates: Candidate[];
};

function boundedText(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && Array.from(text).length <= limit ? text : null;
}

export async function resolveCachedGuestTranslation(
  { entry, approved, candidates }: CachedGuestTranslation,
  language: string,
): Promise<GuestCardTranslation | null> {
  if (entry.headword !== approved.word) return null;
  const limits = DICTIONARY_MEANING_TRANSLATION_LIMITS;
  let best: GuestCardTranslation | null = null;
  let bestFields = 0;
  for (const candidate of candidates) {
    const { provider } = candidate;
    if (provider !== "openai" && provider !== "deepl" && provider !== "gemini") continue;
    const identity = await dictionaryMeaningTranslationIdentity({
      wordEntryId: entry.id,
      word: entry,
      dbLang: language,
      provider,
      localSourceOnly: true,
      expectedSourceContentRevision: candidate.sourceContentRevision,
    }).catch(() => null);
    if (!identity || candidate.sourceContentRevision !== identity.sourceContentRevision ||
      candidate.sourceFingerprint !== identity.fingerprint || candidate.policyVersion !== identity.policyVersion ||
      (candidate.providerRevision !== null && candidate.providerRevision !== identity.providerRevision)) continue;

    const overlay = sanitizeTranslationOverlay(candidate.overlay);
    if (!overlay || identity.request.headword.text !== approved.word.trim()) continue;
    const fields = identity.request.content;
    const matched = fields.filter(field => field.role === "definition" && field.text === approved.definition.trim());
    if (matched.length !== 1) continue;

    const definitionId = matched[0].fieldId;
    const scope = /^(meaning:(\d+):)?definition$/.exec(definitionId);
    if (!scope) continue;
    const meaning = overlay.meanings?.[Number(scope[2] ?? 0)];
    const examplePrefix = (scope[1] ?? "") + "example:";
    const examples = approved.example && fields.filter(field =>
      field.fieldId.startsWith(examplePrefix) && field.text === approved.example?.trim());
    const exampleIndex = examples && examples.length === 1
      ? Number(examples[0].fieldId.slice(examplePrefix.length))
      : -1;
    const result = {
      word: scope[1] ? null : boundedText(
        overlay.entryTranslation?.primaryText ?? overlay.headword ?? overlay.headwordIdiom?.text,
        limits.entryTranslationCharacters,
      ),
      definition: boundedText(meaning?.definition, limits.contentTranslationCharacters),
      example: exampleIndex >= 0 && Array.isArray(meaning?.examples)
        ? boundedText(meaning.examples[exampleIndex], limits.contentTranslationCharacters)
        : null,
    };
    const count = Number(Boolean(result.word)) + Number(Boolean(result.definition)) + Number(Boolean(result.example));
    if (count === 3) return result;
    if (count > bestFields) {
      best = result;
      bestFields = count;
    }
  }
  return best;
}
